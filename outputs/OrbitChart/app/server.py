import json
import hashlib
import mimetypes
import os
from pathlib import Path
import re
import subprocess
import sys
import tempfile
import threading
import time
import uuid
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import urlsplit, unquote

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
from chart import build, ROOT

STORE = Path(
    os.environ.get("ORBIT_DATA")
    or (Path(os.environ["LOCALAPPDATA"]) / "OrbitChart" / "projects")
)
STORE.mkdir(parents=True, exist_ok=True)
MEDIA = STORE / "media"
MEDIA.mkdir(exist_ok=True)
STATE = STORE / "player"
STATE.mkdir(exist_ok=True)
MEDIA_KEY = re.compile(r"[0-9a-f]{64}")
save_lock = threading.Lock()
analysis_lock = threading.Lock()
last_seen = time.monotonic()
close_time = None


def pack(v):
    return json.dumps(
        v, ensure_ascii=False, separators=(",", ":"), allow_nan=False
    ).encode("utf-8")


def project_file(key):
    return STORE / (str(uuid.UUID(key)) + ".json")


def write_atomic(path, data):
    fd, tmp = tempfile.mkstemp(dir=path.parent, suffix=".tmp")
    try:
        with os.fdopen(fd, "wb") as file:
            file.write(data)
        os.replace(tmp, path)
    finally:
        Path(tmp).unlink(missing_ok=True)


def settings_file(path):
    if path == "/api/settings":
        return STATE / "settings.json"
    key = path.removeprefix("/api/binding/")
    if re.fullmatch(r"-?\d{1,9}", key):
        return STATE / ("song-" + key + ".json")
    raise ValueError("曲目 ID 无效")


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def respond(self, code, payload, mime="application/json; charset=utf-8"):
        self.send_response(code)
        self.send_header("Content-Type", mime)
        self.send_header("Content-Length", str(len(payload)))
        self.send_header(
            "Cache-Control",
            "no-store" if mime.startswith("application/json") else "no-cache",
        )
        self.send_header("X-Content-Type-Options", "nosniff")
        self.end_headers()
        try:
            self.wfile.write(payload)
        except (BrokenPipeError, ConnectionResetError, ConnectionAbortedError):
            pass

    def ready(self):
        addr = "127.0.0.1:" + str(self.server.server_port)
        origin = self.headers.get("Origin")
        if self.headers.get("Host") != addr or (origin and origin != "http://" + addr):
            self.respond(403, b"{}")
            return False
        return True

    def do_GET(self):
        global last_seen, close_time
        if not self.ready():
            return
        path = unquote(urlsplit(self.path).path)
        try:
            if path == "/api/ping":
                last_seen, close_time = time.monotonic(), None
                return self.respond(200, b"{}")
            if path == "/api/projects":
                values = []
                for p in STORE.glob("*.json"):
                    try:
                        d = json.loads(p.read_text("utf8"))
                        values.append(
                            dict(id=d["id"], title=d["title"], saved=p.stat().st_mtime)
                        )
                    except (ValueError, KeyError, OSError):
                        continue
                return self.respond(
                    200, pack(sorted(values, key=lambda x: -x["saved"]))
                )
            if path.startswith("/api/project/"):
                return self.respond(200, project_file(path.split("/")[-1]).read_bytes())
            if path == "/api/settings" or path.startswith("/api/binding/"):
                file = settings_file(path)
                return self.respond(200, file.read_bytes() if file.exists() else b"{}")
            if path.startswith("/api/audio/"):
                key = path.split("/")[-1]
                if not MEDIA_KEY.fullmatch(key):
                    raise FileNotFoundError
                return self.respond(
                    200, (MEDIA / key).read_bytes(), "application/octet-stream"
                )
            if path == "/":
                path = "/ui/index.html"
            if not path.startswith(("/ui/", "/library/")):
                raise FileNotFoundError
            p = (ROOT / path.lstrip("/")).resolve()
            folder = ROOT / path.split("/")[1]
            if not p.is_relative_to(folder) or not p.is_file():
                raise FileNotFoundError
            mime = {
                ".js": "text/javascript",
                ".css": "text/css",
                ".json": "application/json",
                ".txt": "text/plain",
                ".html": "text/html",
            }.get(
                p.suffix, mimetypes.guess_type(p.name)[0] or "application/octet-stream"
            )
            self.respond(
                200,
                p.read_bytes(),
                mime + ("; charset=utf-8" if mime.startswith("text/") else ""),
            )
        except (OSError, ValueError):
            self.respond(404, b"{}")

    def do_POST(self):
        global last_seen, close_time
        if not self.ready():
            return
        path = urlsplit(self.path).path
        try:
            size = int(self.headers.get("Content-Length", 0))
            if path == "/api/audio":
                if not 0 < size <= 256 * 1024**2:
                    raise ValueError("配乐文件需在 256 MiB 以内")
                if self.headers.get_content_type() != "application/octet-stream":
                    return self.respond(415, b"{}")
                data = self.rfile.read(size)
                if len(data) != size:
                    raise ValueError("配乐传输不完整")
                key = hashlib.sha256(data).hexdigest()
                path_out = MEDIA / key
                if not path_out.exists():
                    write_atomic(path_out, data)
                return self.respond(200, pack({"key": key}))
            if size < 0 or size > 12_000_000:
                raise ValueError("文件超过大小限制")
            if path == "/api/leave":
                close_time = time.monotonic()
                return self.respond(200, b"{}")
            if self.headers.get_content_type() != "application/json":
                return self.respond(415, b"{}")
            data = json.loads(self.rfile.read(size))
            last_seen = time.monotonic()
            if path == "/api/settings" or path.startswith("/api/binding/"):
                p = settings_file(path)
                if path == "/api/settings":
                    flow, scale, rate = (
                        float(data[k]) for k in ("flow", "scale", "rate")
                    )
                    touch_flow = float(data.get("touchFlow", 0))
                    if "touchFlow" not in data and 10 < flow <= 12:
                        flow = 10.0
                    if not (
                        1 <= flow <= 10.25
                        and (flow * 4).is_integer()
                        and (touch_flow == 0 or 1 <= touch_flow <= 10.25)
                        and (touch_flow * 4).is_integer()
                        and 0.7 <= scale <= 1.4
                        and 0.25 <= rate <= 2
                    ):
                        raise ValueError("播放设置超出范围")
                    hits = data.get("hits")
                    saved = dict(flow=flow, touchFlow=touch_flow, scale=scale, rate=rate)
                    for field in ("sensors", "sensorLabels"):
                        if field in data:
                            if type(data[field]) is not bool:
                                raise ValueError("判定分区设置无效")
                            saved[field] = data[field]
                    data = saved
                    if hits is not None:
                        if not isinstance(hits, dict) or any(
                            type(hits.get(k)) is not bool
                            for k in ("enabled", "tap", "slide", "touch", "br")
                        ):
                            raise ValueError("音符音效设置无效")
                        volume = hits.get("volume")
                        if type(volume) is not int or not 0 <= volume <= 100:
                            raise ValueError("音量超出范围")
                        data["hits"] = {
                            k: hits[k]
                            for k in (
                                "enabled",
                                "volume",
                                "tap",
                                "slide",
                                "touch",
                                "br",
                            )
                        }
                else:
                    key = str(data.get("key", ""))
                    if not MEDIA_KEY.fullmatch(key) or not (MEDIA / key).is_file():
                        raise ValueError("找不到已绑定配乐")
                    data = dict(
                        kind="user", key=key, name=str(data.get("name", ""))[:300]
                    )
                with save_lock:
                    if path == "/api/settings" and p.exists():
                        previous = json.loads(p.read_text("utf8"))
                        for field in ("hits", "sensors", "sensorLabels"):
                            if field not in data and field in previous:
                                data[field] = previous[field]
                    write_atomic(p, pack(data))
                return self.respond(200, b"{}")
            if path in ("/api/preview", "/api/check"):
                check = path.endswith("check")
                if check and not analysis_lock.acquire(False):
                    return self.respond(
                        409, pack({"error": "另一张谱面正在检测，请稍后重试"})
                    )
                try:
                    value = build(
                        data["body"],
                        float(data.get("first", 0)),
                        float(data.get("bpm", 0)),
                        check,
                    )
                finally:
                    if check:
                        analysis_lock.release()
                return self.respond(200, pack(value))
            if path == "/api/project":
                p = project_file(data["id"])
                if not isinstance(data["text"], str) or not isinstance(
                    data["title"], str
                ):
                    raise ValueError("工程数据无效")
                with save_lock:
                    write_atomic(p, pack(data))
                return self.respond(200, b"{}")
            self.respond(404, b"{}")
        except Exception as exc:
            self.respond(400, pack({"error": str(exc) or type(exc).__name__}))


def main():
    headless = "--headless" in sys.argv
    server = ThreadingHTTPServer(
        ("127.0.0.1", int(sys.argv[-1]) if headless else 0), Handler
    )
    url = "http://127.0.0.1:" + str(server.server_port) + "/"
    if not headless:
        candidates = [
            Path(os.environ.get(key, "")) / rel
            for key in ["ProgramFiles(x86)", "ProgramFiles", "LOCALAPPDATA"]
            for rel in [
                "Microsoft/Edge/Application/msedge.exe",
                "Google/Chrome/Application/chrome.exe",
            ]
        ]
        browser = next((p for p in candidates if p.is_file()), None)
        if browser:
            profile = Path(os.environ["LOCALAPPDATA"]) / "OrbitChart" / "Browser"
            subprocess.Popen(
                [
                    str(browser),
                    "--app=" + url,
                    "--user-data-dir=" + str(profile),
                    "--window-size=1410,930",
                    "--no-first-run",
                    "--disable-background-mode",
                ]
            )
        else:
            os.startfile(url)

        def monitor():
            while True:
                time.sleep(5)
                if (
                    close_time and time.monotonic() - close_time > 20
                ) or time.monotonic() - last_seen > 1800:
                    server.shutdown()
                    break

        threading.Thread(target=monitor, daemon=True).start()
    server.serve_forever()


if __name__ == "__main__":
    main()
