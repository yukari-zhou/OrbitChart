"""Cold-plan the library acceptance set and replay only its anonymous contacts."""

import argparse
from collections import Counter
import json
from pathlib import Path
import re
import sys
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "app"))
import chart
import hands
from hand_search import fits


def parse(body, first=0, bpm=0):
    def capture(objects, ordered, rate):
        return objects, [n for _, n in ordered], [row for row, _ in ordered]

    with patch.object(hands, "make_plan", capture):
        return chart.build(body, first, bpm, hand_rate=1)


def judge(body, presses):
    objects, refs, rows = parse(body)
    finger = object()
    track = [hands.Frame(-2, 0j)]
    for at, pad, mode, length in presses:
        center = pad.unitvec * 253 if mode > 0 else pad.vec
        track.extend(
            [hands.Frame(at, center, mode, finger), hands.Frame(at + length, center)]
        )
    details = {}
    hands.verify(objects, refs, rows, [track, [hands.Frame(-2, 0j)]], details)
    return details


def rules():
    pad = hands.Pad
    for frame, grade in [
        (0, 0),
        (2, 1),
        (3, 2),
        (4, 3),
        (5, 4),
        (6, 5),
        (9, 6),
        (10, 7),
    ]:
        for sign in (-1, 1):
            result = judge(
                "(120){4},1,E", [(0.5 + sign * frame / 60 - 0.00001, pad.A1, 1, 0.012)]
            )
            assert result["grades"] == [grade], (frame, sign, result)
            assert result["directions"] == [sign if 0 < grade < 7 else 0]
    assert judge("(120){4},1x,E", [(0.62, pad.A1, 1, 0.02)])["grades"] == [0]
    assert judge("(120){4},1x,E", [(0.66, pad.A1, 1, 0.02)])["grades"] == [7]
    # The physical position selects the outer key even if a stale label says 1.
    assert judge("(120){4},1,E", [(0.5, pad.A5, 1, 0.025)])["grades"] == [7]
    assert judge("(120){4}B1,E", [(0.19, pad.B1, -10, 0.03)])["grades"] == [2]
    for duration, grade in [(0.80, 0), (0.64, 1), (0.40, 3), (0.15, 6)]:
        assert judge("(120){4}1h[2:1],,,E", [(0, pad.A1, 1, duration)])["grades"] == [
            grade
        ]
    assert judge("(120){4}1xh[2:1],,,E", [(0, pad.A1, 1, 0.15)])["grades"] == [6]
    slide = "(120){4}1-5[4:1],,,E"
    path = [
        (0.03, pad.B1, -1, 0.10),
        (0.65, pad.B5, -1, 0.05),
        (0.85, pad.A5, -1, 0.04),
    ]
    assert judge(slide, path)["grades"][1] == 0
    assert judge(slide, path[:-1])["grades"][1] == 6
    assert judge(slide, [(0.02, pad.A1, 1, 0.03), (0.85, pad.A5, 5, 0.03)])["progress"][
        1
    ] == [[]]
    assert (
        judge(
            "(120){4}1-3[4:1],,,E", [(0.02, pad.A1, -1, 0.02), (0.84, pad.A3, -1, 0.03)]
        )["grades"][1]
        > 2
    )
    wifi = chart.hand_preview("(120){4}1w5[2:1],,,,E", 0, 0, 1)
    assert max(wifi["grades"]) <= 2 and len(wifi["progress"][1]) == 3
    assert all(lane[-1][1] == 1 for lane in wifi["progress"][1])
    for bpm, div, expected in [(120, 4, [0, 16]), (220, 16, [8, 8])]:
        body = f"({bpm}){{{div}}}" + "1," * 16 + "E"
        result = chart.hand_preview(body, 0, 0, 1)
        assert max(result["grades"]) <= 2
        presses = [
            sum(bool(b[3]) and not a[3] for a, b in zip(tr, tr[1:]))
            for tr in result["tracks"]
        ]
        assert sorted(presses) == expected, presses
    print(
        "Judgement windows, EX, hold coverage, slide sensors and repeat-key allocation passed."
    )


def song(entry):
    source = (ROOT / "library" / entry["file"]).read_text(encoding="utf-8-sig")
    fields = dict(re.findall(r"^&([^=\n]+)=([^&]*)", source, re.M))
    args = (
        fields["inote_5"].strip(),
        float(fields.get("first_5", fields.get("first", 0))),
        float(fields.get("wholebpm", 0)),
    )
    result = chart.hand_preview(*args, 1)
    token = object()
    tracks = [
        [
            hands.Frame(t, complex(x, y), mode, token if mode else None)
            for t, x, y, mode in tr
        ]
        for tr in result["tracks"]
    ]
    assert len(tracks) == 2
    assert all(fits(tr, h, 1) for h, tr in enumerate(tracks))
    assert hands.safe(*tracks, min(tr[0].t for tr in tracks))
    detail = {}
    inputs = parse(*args)
    hands.verify(*inputs, tracks, detail)
    assert all(
        detail[key] == result[key]
        for key in ("grades", "directions", "judged", "progress")
    )
    counts = Counter(detail["grades"])
    peak = max(
        (
            abs(b.p - a.p) / (b.t - a.t)
            for tr in tracks
            for a, b in zip(tr, tr[1:])
            if b.t > a.t + 1e-7
        ),
        default=0,
    )
    print(
        f"{entry['title']} | {entry['type']} MASTER {entry['levels']['5']} | "
        f"CP {counts[0]} / P {counts[1]+counts[2]} / GREAT {sum(counts[g] for g in (3,4,5))} / "
        f"GOOD {counts[6]} / MISS {counts[7]} | {peak/1000:.3f} m/s",
        flush=True,
    )
    assert counts and max(counts) <= 2


if __name__ == "__main__":
    arg = argparse.ArgumentParser(description=__doc__)
    arg.add_argument(
        "--rules", action="store_true", help="only run the short rule regressions"
    )
    arg.add_argument("ids", nargs="*", help="library song IDs (MASTER)")
    options = arg.parse_args()
    rules()
    if not options.rules:
        catalog = {
            str(e["id"]): e
            for e in json.loads(
                (ROOT / "library/catalog.json").read_text(encoding="utf8")
            )
        }
        for key in options.ids or (
            "571", "689", "11026", "11106", "11554", "11646", "11885", "11889", "11993", "12024"
        ):
            song(catalog[str(int(key))])
