import math
import pathlib
import re
import sys
import threading
from collections import defaultdict
from functools import lru_cache

ROOT = pathlib.Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "engine"))
from core import JUDGE_TPS, REPORT_WRITER
from judge import JudgeManager, StaticMuriChecker
from majparse import NoteActionConverter, SimaiParser
from simai import (
    SimaiTap,
    SimaiHold,
    SimaiTouch,
    SimaiTouchHold,
    SimaiSlideChain,
    SimaiWifi,
)
from slides import init

init()
local = threading.local()


def engine_message(*args, **kwargs):
    if getattr(local, "input_messages", None) is not None:
        local.input_messages.append(" ".join(map(str, args)))


REPORT_WRITER.writeln = engine_message
REPORT_WRITER.writeln_no_stdout = engine_message
TOKEN = re.compile(
    r"\|\|.*|<HS?\*?[-+.\d]+>|\([^)]*\)|\{[^}]*\}|[,/\x60]|\s+|(?:(?!<HS?\*?[-+.\d]+>)[^,/\x60(){}\s|])+|.",
    re.I,
)
SIMPLE = re.compile(
    r"(?:[1-8]+|(?:[1-8]|[ABDE][1-8]|C[12]?)[bxfh@$]*)(?:\[[\d.:#]+\][bxfh@$]*)?"
)
SLIDE = re.compile(
    r"[1-8][bx@$?!]*(?:(?:pp|qq|[pqv^<>szw-])[1-8]|V[1-8]{2})(?:[1-8pqv^<>szwVb*.\d:#\[\]-])*"
)
ROUND = lambda t: round(t / JUDGE_TPS, 6)


@lru_cache(maxsize=2048)
def sampled(shape):
    from slides import SlideInfo, WifiInfo

    paths = (
        WifiInfo.get(shape).tri_path if "w" in shape else [SlideInfo.get(shape).path]
    )
    result = []
    for path in paths:
        count = max(10, min(130, round(path.length() / 13)))
        pts = [path.point(i / count) for i in range(count + 1)]
        result.append([[round(p.real, 2), round(p.imag, 2)] for p in pts])
    return result


@lru_cache(maxsize=2)
def hand_preview(body, first, base, rate):
    if not 0.25 <= rate <= 2:
        raise ValueError("双手模拟播放速度超出范围")
    return build(body, first, base, hand_rate=rate)


def build(body, first=0, base=0, analyze=False, hand_rate=None):
    if len(body) > 1200000 or not math.isfinite(first) or abs(first) > 3600:
        raise ValueError("谱面过大或首音偏移超出范围")
    bpm, div, seconds, hs = base, 4.0, None, 1.0
    now, stagger = first, 0.0
    objects, rows, tempo, errors, paths, loc = [], [], [], [], {}, {}
    each, origins = [], {}
    hand_notes = []
    source_positions = {}
    line_times = []

    def mark_source(moment, line, cell, priority):
        # One musical instant can span lines, such as a note followed by a
        # comma on its own line. Prefer the note to its controls or separator.
        time = round(moment, 6)
        existing = source_positions.get(time)
        if existing is None or priority > existing[0]:
            source_positions[time] = (priority, line, cell)

    def error(msg, line, col, word):
        if len(errors) < 100:
            errors.append(
                dict(
                    type="Syntax",
                    message=msg,
                    line=line,
                    col=col,
                    word=word,
                    t=now + stagger,
                )
            )

    def flush():
        if each:
            group = SimaiParser.workup_each(each)
            objects.extend(group)
            for g in group:
                if hasattr(g, "children"):
                    origins[id(g)] = origins[id(g.children[0])]
            each.clear()

    ended = False
    for line, s in enumerate(body.splitlines(), 1):
        if not analyze:
            line_times.append(round(now + stagger, 6))
        cell = 0
        for match in TOKEN.finditer(s):
            word, col = match[0], match.start() + 1
            if word.isspace() or word.startswith("||"):
                continue
            moment = now + stagger
            if word == "E":
                if not analyze:
                    mark_source(moment, line, cell, 1)
                ended = True
                break
            try:
                priority = 0
                if word.startswith("("):
                    value = float(word[1:-1])
                    if not 0 < value <= 10000:
                        raise ValueError("BPM 必须在 0 到 10000 之间")
                    bpm = value
                    tempo.append([round(now, 6), bpm])
                elif word.startswith("{"):
                    raw = word[1:-1]
                    value = float(raw.lstrip("#"))
                    if not math.isfinite(value) or value <= 0:
                        raise ValueError("分拍长度必须大于零")
                    if raw.startswith("#"):
                        seconds = value
                    else:
                        div, seconds = value, None
                elif word.upper().startswith("<H"):
                    next_hs = float(
                        word.upper().removeprefix("<HS").removeprefix("<H").strip("*>")
                    )
                    if not 0 < next_hs <= 100:
                        raise ValueError("HS 流速倍率须为正数")
                    hs = next_hs
                elif word in (",", "/", "\x60"):
                    priority = 1
                    if word != "/":
                        flush()
                        if bpm <= 0:
                            raise ValueError("请在谱面起始处指定 BPM，例如 (150)")
                        if word == ",":
                            now += seconds if seconds is not None else 240 / (bpm * div)
                            stagger = 0.0
                        else:
                            stagger += 1.875 / bpm
                else:
                    priority = 2
                    if bpm <= 0:
                        raise ValueError("缺少起始 BPM")
                    if not (SIMPLE.fullmatch(word) or SLIDE.fullmatch(word)):
                        raise ValueError("无法识别的 Simai 音符或括号")
                    local.input_messages = []
                    try:
                        notes = SimaiParser._parse_note(
                            (line, col + len(word), word),
                            word,
                            (now + stagger) * JUDGE_TPS,
                            bpm,
                        )
                        if local.input_messages:
                            raise ValueError(local.input_messages[0])
                    finally:
                        local.input_messages = None
                    if not notes:
                        raise ValueError("未能解析该音符")
                    if any(
                        not math.isfinite(getattr(n, "end_moment", n.moment))
                        or getattr(n, "end_moment", n.moment) < n.moment
                        or getattr(n, "end_moment", n.moment) > 3600 * JUDGE_TPS
                        for n in notes
                    ):
                        raise ValueError("时长无效或超过一小时")
                    for n in notes:
                        location = dict(
                            line=line, col=col, word=word, t=ROUND(n.moment)
                        )
                        origins[id(n)] = location
                        loc[n.cursor] = location
                        t = ROUND(n.moment)
                        row = dict(
                            t=t,
                            end=ROUND(getattr(n, "end_moment", n.moment)),
                            line=line,
                            col=col,
                            hs=hs,
                        )
                        if isinstance(n, (SimaiSlideChain, SimaiWifi)):
                            keys = (
                                list(n.shapes)
                                if isinstance(n, SimaiSlideChain)
                                else [n.shape]
                            )
                            durations = (
                                list(n.durations)
                                if isinstance(n, SimaiSlideChain)
                                else [n.duration]
                            )
                            if any(d <= 0 for d in durations):
                                raise ValueError("Slide 长度必须大于零")
                            for key in keys:
                                if key not in paths:
                                    paths[key] = sampled(key)
                            row.update(
                                kind="slide",
                                key=n.start,
                                shoot=ROUND(n.shoot_moment),
                                shapes=keys,
                                lengths=[ROUND(d) for d in durations],
                                br=(
                                    "b"
                                    in re.split(r"[-^v<>Vpqszw]", n.cursor[2], 1)[-1]
                                ),
                                hide="!" in word,
                            )
                        else:
                            char = n.cursor[2]
                            kind = {
                                SimaiTap: "tap",
                                SimaiHold: "hold",
                                SimaiTouch: "touch",
                                SimaiTouchHold: "touchhold",
                            }[type(n)]
                            if "h" in char and kind in ("tap", "touch"):
                                # The judge models a very short hold as a press.
                                # Keep its written shape and duration for playback.
                                sig = re.search(r"\[([^]]+)\]", char)
                                duration = (
                                    SimaiParser._parse_hold_duration(sig[1], bpm)
                                    / JUDGE_TPS
                                    if sig
                                    else 240 / (bpm * 1280)
                                )
                                kind = "hold" if kind == "tap" else "touchhold"
                                row["end"] = round(t + duration, 6)
                            if (
                                kind == "tap"
                                and (char.endswith("_") or "$" in char)
                                and "@" not in char
                            ):
                                kind = "star"
                            row.update(
                                kind=kind,
                                key=getattr(n, "idx", 0),
                                pad=n.pad.name,
                                xy=[round(n.pad.vec.real, 2), round(n.pad.vec.imag, 2)],
                                br="b" in char,
                                ex="x" in char,
                                firework="f" in char,
                            )
                        rows.append(row)
                        if hand_rate is not None:
                            hand_notes.append((row,n))
                    each.extend(notes)
                if not analyze and word != "/":
                    mark_source(moment, line, cell, priority)
            except (
                ValueError,
                KeyError,
                IndexError,
                ZeroDivisionError,
                StopIteration,
                AssertionError,
                OverflowError,
            ) as exc:
                error(str(exc) or "无效的音符形状或时值", line, col, word)
            if word in (",", "\x60"):
                cell += 1
            if len(rows) > 30000 or now > 3600:
                raise ValueError("单张谱面上限为一小时、三万个音符")
        if ended:
            break
    flush()
    if hand_rate is not None:
        from hands import make_plan
        return make_plan(objects, sorted(hand_notes, key=lambda item:item[0]["t"]), hand_rate)
    if base > 0 and (not tempo or tempo[0][0] > round(first, 6)):
        tempo.insert(0, [first, base])
    if not rows and not errors:
        error("谱面中尚无音符", 1, 1, "")
    counts = defaultdict(int)
    for n in rows:
        counts[
            (
                "slide" if n["kind"] == "slide" else "head",
                round(n.get("shoot", n["t"]), 5),
            )
        ] += 1
    for n in rows:
        n["each"] = (
            counts[
                (
                    "slide" if n["kind"] == "slide" else "head",
                    round(n.get("shoot", n["t"]), 5),
                )
            ]
            > 1
        )
    if analyze:
        if errors:
            return {"syntax": errors, "records": []}
        objects.sort(key=lambda n: n.moment)
        SimaiParser.post_parse_workup(objects)
        for n in objects:
            loc[n.cursor] = origins[id(n)]
        actions = NoteActionConverter.generate_action(objects)
        static = StaticMuriChecker.check(objects)
        judge = JudgeManager()
        judge.load_chart(objects, actions)
        if objects:
            judge.timer = min(judge.timer, objects[0].moment - 3 * JUDGE_TPS)
        while judge.note_pointer < len(objects) or judge.active_notes:
            judge.tick(1)
        reports = []
        for phase, records in [("static", static), ("dynamic", judge.muri_record_list)]:
            for r in records:
                cause = r.get("cause", [])
                causes = cause if isinstance(cause, list) else [cause]
                refs = [
                    v
                    for v in [r.get("affected"), *causes]
                    if isinstance(v, dict) and "line" in v
                ]
                items = [
                    loc.get(
                        (v["line"], v["col"], v["note"]),
                        dict(
                            line=v["line"],
                            col=max(1, v["col"] - len(v["note"])),
                            word=v["note"],
                            t=r.get("time", 0),
                        ),
                    )
                    for v in refs
                ]
                if items:
                    record = dict(
                        phase=phase,
                        type=r["type"],
                        items=items,
                        t=r.get("time", items[0]["t"]),
                        hands=r.get("hand_count"),
                        areas=r.get("judge_areas", []),
                    )
                    if "delta" in r:
                        record["ms"] = round(r["delta"] * 1000 / JUDGE_TPS)
                    reports.append(record)
        return {"syntax": [], "records": reports}
    return dict(
        notes=sorted(rows, key=lambda n: n["t"]),
        lineTimes=line_times,
        sourceCues=[
            [time, line, cell]
            for time, (_, line, cell) in sorted(source_positions.items())
        ],
        paths=paths,
        bpm=tempo,
        duration=round(max(now, max((n["end"] for n in rows), default=0)) + 0.65, 5),
        start=min(0, first),
        syntax=errors,
    )
