import json
import hashlib
import mimetypes
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
import tempfile
import threading
import time
import uuid
import zipfile
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import urlsplit, unquote

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
from chart import build, hand_preview, ROOT

STORE = Path(
    os.environ.get("ORBIT_DATA")
    or (Path(os.environ["LOCALAPPDATA"]) / "OrbitChart" / "projects")
)
STORE.mkdir(parents=True, exist_ok=True)
MEDIA = STORE / "media"
MEDIA.mkdir(exist_ok=True)
JACKETS = STORE / "jackets"
JACKETS.mkdir(exist_ok=True)
STATE = STORE / "player"
STATE.mkdir(exist_ok=True)
MEDIA_KEY = re.compile(r"[0-9a-f]{64}")
save_lock = threading.Lock()
analysis_lock = threading.Lock()
hand_jobs = {}
hand_lock = threading.Lock()
last_seen = time.monotonic()
close_time = None


def pack(v):
    return json.dumps(
        v, ensure_ascii=False, separators=(",", ":"), allow_nan=False
    ).encode("utf-8")


def project_file(key):
    return STORE / (str(uuid.UUID(key)) + ".json")


def jacket_type(data):
    if data.startswith(b"\xff\xd8\xff"):
        return "image/jpeg"
    if data.startswith(b"\x89PNG\r\n\x1a\n"):
        return "image/png"
    if data[:4] == b"RIFF" and data[8:12] == b"WEBP":
        return "image/webp"
    raise ValueError("曲绘格式须为 JPEG、PNG 或 WebP")


def audio_extension(stream, original_name):
    header = stream.read(16)
    if header.startswith(b"ID3") and len(header) >= 10:
        # ID3 tags also appear ahead of raw AAC frames.
        size = 0
        for value in header[6:10]:
            size = (size << 7) | (value & 0x7F)
        footer = 10 if header[3] == 4 and header[5] & 0x10 else 0
        stream.seek(10 + size + footer)
        header = stream.read(16)
    if header.startswith(b"OggS"):
        return ".ogg"
    if header.startswith(b"fLaC"):
        return ".flac"
    if header[:4] in (b"RIFF", b"RF64", b"RIFX") and header[8:12] == b"WAVE":
        return ".wav"
    if header[4:8] == b"ftyp":
        return ".m4a"
    if header.startswith(b"\x1a\x45\xdf\xa3"):
        return ".webm"
    if header[:4] == b"FORM" and header[8:12] in (b"AIFF", b"AIFC"):
        return ".aiff"
    if len(header) >= 2 and header[0] == 0xFF:
        if header[1] & 0xF6 == 0xF0:
            return ".aac"
        if header[1] & 0xE0 == 0xE0 and header[1] & 0x06:
            return ".mp3"
    # Some decodable files have leading padding or a nonstandard container header.
    suffix = Path(original_name).suffix.lower()
    suffix = {".mp4": ".m4a", ".opus": ".ogg", ".aif": ".aiff"}.get(suffix, suffix)
    if suffix in (".ogg", ".flac", ".wav", ".m4a", ".aac", ".mp3", ".webm", ".aiff"):
        return suffix
    raise ValueError("无法识别已绑定配乐的文件格式，请重新绑定音频文件")


def build_package(output, data):
    text = data.get("text")
    if not isinstance(text, str) or not text.strip():
        raise ValueError("缺少待导出的谱面源码")
    library = ROOT / "library"
    songs = None
    with zipfile.ZipFile(output, "w") as archive:
        archive.writestr("maidata.txt", text.encode("utf-8"), zipfile.ZIP_DEFLATED)
        for field, label, cache, folder, stem in (
            ("audio", "配乐", MEDIA, "audio", "track"),
            ("jacket", "曲绘", JACKETS, "jackets", "jacket"),
        ):
            ref = data.get(field + "Ref")
            if ref is None:
                continue
            if not isinstance(ref, dict):
                raise ValueError(label + "引用无效")
            if ref.get("kind") == "user":
                key = ref.get("key")
                if not isinstance(key, str) or not MEDIA_KEY.fullmatch(key):
                    raise ValueError(label + "引用无效")
                base, path = cache, cache / key
            elif ref.get("kind") == "demo":
                base = ROOT / "ui"
                path = base / ("demo.wav" if field == "audio" else "demo-jacket.jpg")
            elif ref.get("kind") == "library":
                if type(ref.get("id")) is not int:
                    raise ValueError("曲目 ID 无效")
                if songs is None:
                    songs = {s["id"]: s for s in json.loads((library / "catalog.json").read_text("utf-8"))}
                asset = songs.get(ref["id"], {}).get(field)
                if not asset:
                    raise ValueError("曲库中找不到已绑定的" + label)
                base, path = library / folder, library / asset
            else:
                raise ValueError(label + "引用无效")
            path = path.resolve()
            if not path.is_relative_to(base.resolve()) or not path.is_file():
                raise ValueError("已绑定的" + label + "文件缺失，请重新绑定后导出")
            with path.open("rb") as source:
                if field == "audio":
                    suffix = audio_extension(source, str(ref.get("name") or path.name))
                else:
                    mime = jacket_type(source.read(12))
                    suffix = {"image/jpeg": ".jpg", "image/png": ".png", "image/webp": ".webp"}[mime]
                source.seek(0)
                with archive.open(stem + suffix, "w") as member:
                    shutil.copyfileobj(source, member, length=256 * 1024)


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
            if path.startswith("/api/hand-progress/"):
                with hand_lock:
                    job=hand_jobs.get(path.rsplit("/",1)[-1])
                    message=job["message"] if job else ""
                return self.respond(200,pack({"message":message}))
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
            if path.startswith("/api/jacket/"):
                key = path.removeprefix("/api/jacket/")
                if not MEDIA_KEY.fullmatch(key):
                    raise FileNotFoundError
                picture = (JACKETS / key).read_bytes()
                return self.respond(200, picture, jacket_type(picture))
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
            if path == "/api/jacket":
                if not 0 < size <= 24 * 1024**2:
                    raise ValueError("曲绘文件需在 24 MiB 以内")
                if self.headers.get_content_type() not in (
                    "application/octet-stream", "image/jpeg", "image/png", "image/webp"
                ):
                    return self.respond(415, b"{}")
                data = self.rfile.read(size)
                if len(data) != size:
                    raise ValueError("曲绘传输不完整")
                jacket_type(data)
                key = hashlib.sha256(data).hexdigest()
                if not (JACKETS / key).exists():
                    write_atomic(JACKETS / key, data)
                return self.respond(200, pack({"key": key}))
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
            if path == "/api/export-package":
                with tempfile.TemporaryFile() as package:
                    build_package(package, data)
                    self.send_response(200)
                    self.send_header("Content-Type", "application/zip")
                    self.send_header("Content-Length", str(package.tell()))
                    self.send_header("Content-Disposition", "attachment")
                    self.send_header("Cache-Control", "no-store")
                    self.send_header("X-Content-Type-Options", "nosniff")
                    self.end_headers()
                    package.seek(0)
                    try:
                        shutil.copyfileobj(package, self.wfile, length=256 * 1024)
                    except (BrokenPipeError, ConnectionResetError, ConnectionAbortedError):
                        pass
                return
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
                    if "layout" in data:
                        layout = data["layout"]
                        if not isinstance(layout, dict):
                            raise ValueError("面板尺寸无效")
                        wing, upper = layout.get("wing"), layout.get("upper")
                        if (type(wing) is not int or not 150 <= wing <= 500 or
                            type(upper) is not int or not (upper == 0 or 380 <= upper <= 1000)):
                            raise ValueError("面板尺寸无效")
                        saved["layout"] = {"wing": wing, "upper": upper}
                        for field in ("previewWidth", "txtWidth"):
                            if field in layout:
                                size = layout[field]
                                if type(size) is not int or not 0 <= size <= 10000:
                                    raise ValueError("面板宽度无效")
                                saved["layout"][field] = size
                        if "wave" in layout:
                            wave = layout["wave"]
                            if type(wave) is not int or not 0 <= wave <= 1000:
                                raise ValueError("波形栏宽度无效")
                            saved["layout"]["wave"] = wave
                    if "jacketBrightness" in data:
                        brightness = data["jacketBrightness"]
                        if type(brightness) is not int or not 0 <= brightness <= 100:
                            raise ValueError("曲绘亮度须在 0 到 100 之间")
                        saved["jacketBrightness"] = brightness
                    for field in ("sensors", "sensorLabels", "hands", "rotateStars", "metronome"):
                        if field in data:
                            if type(data[field]) is not bool:
                                raise ValueError("播放显示设置无效")
                            saved[field] = data[field]
                    data = saved
                    if hits is not None:
                        if not isinstance(hits, dict) or any(
                            type(hits.get(k)) is not bool
                            for k in ("enabled", "tap", "slide", "touch", "br")
                        ):
                            raise ValueError("音符音效设置无效")
                        volume = hits.get("volume")
                        if type(volume) is not int or not 0 <= volume <= 400:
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
                        for field in (
                            "hits",
                            "sensors",
                            "sensorLabels",
                            "hands",
                            "rotateStars",
                            "metronome",
                            "layout",
                            "jacketBrightness",
                        ):
                            if field not in data and field in previous:
                                data[field] = previous[field]
                    write_atomic(p, pack(data))
                return self.respond(200, b"{}")
            if path == "/api/hand-cancel":
                with hand_lock:
                    job = hand_jobs.get(data["job"])
                    if job:
                        job["stop"].set()
                return self.respond(200, b"{}")
            if path == "/api/hands":
                from hands import planning

                token = str(uuid.UUID(data["job"])) if data.get("job") else None
                job = {"message": "正在分配左右手…", "stop": threading.Event()}

                def notify(message):
                    if job["stop"].is_set():
                        raise InterruptedError("双手规划已取消")
                    if message:
                        job["message"] = message

                if token:
                    with hand_lock:
                        hand_jobs[token] = job
                    planning.notify = notify
                try:
                    result = hand_preview(
                        data["body"],
                        float(data.get("first", 0)),
                        float(data.get("bpm", 0)),
                        float(data.get("rate", 1)),
                    )
                    return self.respond(200, pack(result))
                finally:
                    if token:
                        planning.notify = None
                        with hand_lock:
                            hand_jobs.pop(token, None)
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
