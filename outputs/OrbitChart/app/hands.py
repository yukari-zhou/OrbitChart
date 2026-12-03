"""Plan two finite-speed hands in board coordinates, then judge their actual inputs."""

from bisect import bisect_left, bisect_right
from copy import copy, deepcopy
from functools import lru_cache
from math import atan2, ceil, floor, pi, sqrt
from typing import NamedTuple
from threading import local

from core import JUDGE_TPS as TPS, TAP_AVAILABLE, JudgeResult, Pad
from simai import (
    SimaiHold,
    SimaiSlideChain,
    SimaiTap,
    SimaiTouch,
    SimaiTouchGroup,
    SimaiTouchHold,
    SimaiWifi,
)
from slides import SlideInfo, WifiInfo


# core.py maps one board unit to one millimetre. These are model parameters.
SPEED = 4600
ACCEL = 85000
PALM_GAP = 38
SHOULDER = (-155 + 302j, 155 + 302j)
REST = (-130 + 108j, 130 + 108j)
planning = local()


def report_progress(message=None):
    callback = getattr(planning, "notify", None)
    if callback is not None:
        callback(message)


class Frame(NamedTuple):
    t: float
    p: complex
    mode: int = 0  # outgoing segment: raised, button 1..8, or negative contact radius
    owner: object = None
    handing_over: bool = False


class Continuation(NamedTuple):
    slide: SimaiSlideChain
    split: float


class TouchGrip(NamedTuple):
    center: complex
    radius: int
    children: tuple


def disk_centers(pads, radius):
    # A nonempty intersection of disks contains a centre or two intersecting rims.
    for i, a in enumerate(pads):
        yield a.vec
        ra = a.radius + radius - 2
        for b in pads[:i]:
            d = abs(b.vec - a.vec)
            rb = b.radius + radius - 2
            if not abs(ra - rb) < d <= ra + rb:
                continue
            along = (ra * ra - rb * rb + d * d) / (2 * d)
            axis = (b.vec - a.vec) / d
            side = 1j * axis * sqrt(max(0, ra * ra - along * along))
            center = a.vec + axis * along
            yield center + side
            yield center - side


@lru_cache(maxsize=512)
def touch_spans(pads):
    maximum = 85

    def fit(group):
        low, high, best = 9, maximum, None
        while low <= high:
            radius = (low + high) // 2
            center = next(
                (
                    p
                    for p in disk_centers(group, radius)
                    if all(pad.check(p, radius - 1) for pad in group)
                ),
                None,
            )
            if center is None:
                low = radius + 1
            else:
                best = center, radius
                high = radius - 1
        return best

    one = fit(pads)
    if one:
        return [(pads, *one)]
    hulls = {
        tuple(p for p in pads if p.check(c, maximum - 2))
        for c in disk_centers(pads, maximum)
    }
    for group in sorted(hulls, key=lambda g: (-len(g), tuple(p.value for p in g))):
        rest = tuple(p for p in pads if p not in group)
        if not group or not rest:
            continue
        anchor, other = fit(group), fit(rest)
        if anchor and other:
            return [(group, *anchor), (rest, *other)]
    first = max(
        (g for g in hulls if g and fit(g)),
        key=lambda g: (len(g), tuple(p.value for p in g)),
    )
    rest = tuple(p for p in pads if p not in first)
    return [(first, *fit(first)), *touch_spans(rest)]


def handover(note, lane, rate):
    duration = lane[-2].t
    length = sum(abs(a.p - b.p) for a, b in zip(lane, lane[1:]))
    if duration < 0.52 * rate or length * rate / duration > 1150:
        return None
    zones = set().union(*note.judge_sequence)
    for k in sorted(
        range(1, len(lane) - 2), key=lambda i: abs(lane[i].t - duration * 0.5)
    ):
        cut = lane[k].t
        if min(cut, duration - cut) < 0.18 * rate:
            continue
        a = next(
            (i for i in range(k - 1, 0, -1) if abs(lane[i].p - lane[k].p) >= 23), None
        )
        b = next(
            (
                i
                for i in range(k + 1, len(lane) - 1)
                if abs(lane[i].p - lane[k].p) >= 23
            ),
            None,
        )
        if a is None or b is None or abs(lane[a].p - lane[b].p) < PALM_GAP + 4:
            continue
        if not any(p.check(lane[a].p, 25) and p.check(lane[b].p, 25) for p in zones):
            continue
        overlap = min(0.018 * rate, cut - lane[a].t, lane[b].t - cut)
        if overlap < 0.007 * rate:
            continue
        start = cut - overlap
        first = lane[: a + 1] + [Frame(cut + overlap, lane[a].p)]
        second = [Frame(0, lane[b].p, -28)] + [
            Frame(f.t - start, f.p, f.mode) for f in lane[b:]
        ]
        return first, start, second
    return None


def dot(a, b):
    return a.real * b.real + a.imag * b.imag


def segment_gap(a, za, b, zb, c, zc, d, zd):
    """Closest distance between two finite links in 3D."""
    u, v, w = b - a, d - c, a - c
    uz, vz, wz = zb - za, zd - zc, za - zc
    uu, vv, uv = dot(u, u) + uz * uz, dot(v, v) + vz * vz, dot(u, v) + uz * vz
    uw, vw = dot(u, w) + uz * wz, dot(v, w) + vz * wz
    denom = uu * vv - uv * uv
    s = max(0, min(1, (uv * vw - vv * uw) / denom)) if denom > 1e-8 else 0
    t = (uv * s + vw) / vv
    if t < 0 or t > 1:
        t = max(0, min(1, t))
        s = max(0, min(1, (uv * t - uw) / uu))
    return sqrt(abs(w + s * u - t * v) ** 2 + (wz + s * uz - t * vz) ** 2)


def clearance(l, r):
    a, b = SHOULDER
    # Most ordinary alternating patterns keep the entire arms in separate lanes.
    horizontal = min(r.real, b.real) - max(l.real, a.real)
    if horizontal >= PALM_GAP + 8:
        return horizontal - PALM_GAP
    palms = abs(l - r) - PALM_GAP
    if palms < 0:
        return palms
    # The right forearm may pass above the left. Elbows sit outside the
    # shoulders; their position moves continuously with the wrist.
    le, re = (a + l) / 2 - 48 + 20j, (b + r) / 2 + 48 + 20j
    return min(
        palms,
        segment_gap(l, 0, le, 115, r, 0, re, 220) - 28,
        segment_gap(l, 0, le, 115, b, 210, re, 220) - 34,
        segment_gap(r, 0, re, 220, a, 210, le, 115) - 34,
        segment_gap(a, 210, le, 115, b, 210, re, 220) - 36,
    )


def swept(l0, l1, r0, r1):
    # Midpoint clearance minus maximum relative travel bounds the whole interval.
    lm, rm = (l0 + l1) / 2, (r0 + r1) / 2
    margin = clearance(lm, rm)
    if margin < 0:
        return False
    travel = (abs(l1 - l0) + abs(r1 - r0)) / 2
    if margin >= travel:
        return True
    if travel < 0.2:
        return False
    return swept(l0, lm, r0, rm) and swept(lm, l1, rm, r1)


def index_at(track, t):
    return max(0, bisect_right(track, t, key=lambda f: f.t) - 1)


def position(track, i, t):
    f = track[i]
    if i + 1 == len(track) or t <= f.t:
        return f.p
    g = track[i + 1]
    return f.p + (g.p - f.p) * ((t - f.t) / (g.t - f.t))


def outer_pad(center):
    if 229 <= abs(center) <= 280:
        sector = floor(atan2(center.real, -center.imag) / (pi / 4)) % 8
        return Pad((sector + 1) % 8)


def safe(left, right, start, until=float("inf")):
    i, j = index_at(left, start), index_at(right, start)
    l, r = position(left, i, start), position(right, j, start)
    while i + 1 < len(left) or j + 1 < len(right):
        lt = left[i + 1].t if i + 1 < len(left) else float("inf")
        rt = right[j + 1].t if j + 1 < len(right) else float("inf")
        t = min(lt, rt, until)
        nl, nr = position(left, i, t), position(right, j, t)
        if not swept(l, nl, r, nr):
            return False
        if t >= until:
            break
        i += lt == t
        j += rt == t
        l, r = nl, nr
    return True


def approach(previous, start, target, rate, via=None):
    # Acceleration-limited travel with a raised hand, including time to re-arm.
    stops = [previous.p, target] if via is None else [previous.p, via, target]
    parts = []
    elapsed = 0
    for a, b in zip(stops, stops[1:]):
        distance = abs(b - a)
        if distance < 1e-8:
            continue
        ramp = min(SPEED / ACCEL, sqrt(distance / ACCEL))
        vmax = ACCEL * ramp
        cruise = max(0, distance / vmax - ramp)
        for u in (0, 0.25, 0.5, 0.75, 1):
            parts.append(
                Frame(
                    elapsed + u * ramp,
                    a + (b - a) * (0.5 * ACCEL * (u * ramp) ** 2 / distance),
                )
            )
        for u in (0.75, 0.5, 0.25):
            parts.append(
                Frame(
                    elapsed + 2 * ramp + cruise - u * ramp,
                    b - (b - a) * (0.5 * ACCEL * (u * ramp) ** 2 / distance),
                )
            )
        if cruise > 1e-8:
            parts.insert(
                len(parts) - 3,
                Frame(
                    elapsed + ramp + cruise,
                    b - (b - a) * (0.5 * ACCEL * ramp * ramp / distance),
                ),
            )
        elapsed += 2 * ramp + cruise
    depart = start - elapsed * rate
    if depart < previous.t - 1e-8 or start < previous.t + 0.014 * rate - 1e-8:
        return None
    return [Frame(max(previous.t, depart + f.t * rate), f.p) for f in parts]


@lru_cache(maxsize=1024)
def slide_points(shape):
    if "w" in shape:
        paths = WifiInfo.get(shape).di_real_path
        count = 28
        lanes = [[], []]
        initial = paths[1].point(0.2) - paths[0].point(0.2)
        for i in range(count + 1):
            a, b = (path.point(i / count) for path in paths)
            d = b - a or initial
            offset = d / abs(d) * max(0, (54 - abs(b - a)) / 2)
            lanes[0].append((a - offset) * 0.94)
            lanes[1].append((b + offset) * 0.94)
        return lanes
    path = SlideInfo.get(shape).real_path
    count = min(120, max(12, ceil(path.length() / 15)))
    pts = [path.point(i / count) * 0.88 for i in range(count + 1)]
    # Round sharp turns within the sensor footprint.
    return [
        [
            pts[0],
            *[(a + 2 * b + c) / 4 for a, b, c in zip(pts, pts[1:], pts[2:])],
            pts[-1],
        ]
    ]


def stroke_clock(lanes, duration, rate):
    # A common clock keeps both WiFi palms together. Curvature and stopping
    # distance limit the speed at each waypoint in addition to the peak limit.
    lengths = [
        max(abs(p[i] - p[i - 1]) for p in lanes) for i in range(1, len(lanes[0]))
    ]
    speeds = [0.0]
    for i, d in enumerate(lengths[:-1], 1):
        bend = max(
            abs(
                (p[i] - p[i - 1]) / max(abs(p[i] - p[i - 1]), 1e-8)
                - (p[i + 1] - p[i]) / max(abs(p[i + 1] - p[i]), 1e-8)
            )
            for p in lanes
        )
        speeds.append(
            min(
                SPEED,
                sqrt(ACCEL * min(d, lengths[i]) / max(0.001, bend)),
                sqrt(speeds[-1] ** 2 + 2 * ACCEL * d),
            )
        )
    speeds.append(0.0)
    for i in range(len(lengths) - 1, -1, -1):
        speeds[i] = min(speeds[i], sqrt(speeds[i + 1] ** 2 + 2 * ACCEL * lengths[i]))
    times = [0.0]
    for i, d in enumerate(lengths):
        times.append(times[-1] + 2 * d / max(0.001, speeds[i] + speeds[i + 1]) * rate)
    factor = max(1, duration / max(1e-8, times[-1]))
    return [t * factor for t in times]


def slide_strokes(note, rate, spread, brisk=False):
    wifi = isinstance(note, SimaiWifi)
    lanes = [[], []] if wifi else [[]]
    offset = 0
    parts = (
        [(note.shape, note.duration)]
        if wifi
        else list(zip(note.shapes, note.durations))
    )
    for index, (shape, duration) in enumerate(parts):
        pts = slide_points(shape)
        if not wifi and index == 0 and spread:
            points = pts[0]
            pts = [[p + spread * max(0, 1 - abs(p - points[0]) / 145) for p in points]]
        seconds = duration / TPS
        if index == len(parts) - 1:
            info = note.info if wifi else note.segment_infos[-1]
            goals = (
                [lane[-1] for lane in info.tri_judge_sequence]
                if wifi
                else [info.judge_sequence[-1]]
            )

            def covers_tail(i):
                return all(
                    any(
                        pad.check(lane[i], 42 if wifi else 20)
                        for lane in pts
                        for pad in zone
                    )
                    for zone in goals
                )

            cut = len(pts[0]) - 1
            while cut > 2 and covers_tail(cut - 1):
                cut -= 1
            cut = min(len(pts[0]) - 1, cut + 1)
            seconds *= cut / (len(pts[0]) - 1)
            pts = [lane[: cut + 1] for lane in pts]
        times = stroke_clock(pts, 0 if brisk else seconds, rate)
        for frames, points in zip(lanes, pts):
            frames.extend(
                Frame(offset + t, p, -50 if wifi else -28)
                for t, p in zip(times, points)
                if not frames or offset + t > frames[-1].t + 1e-8
            )
        offset += times[-1]
    if not brisk and offset > 0.5 * rate:
        # The palms meet a tail sensor before their centres reach the tip.
        # Align that physical entry with the guide on long, slow strokes.
        def in_tail(i):
            return all(
                any(
                    pad.check(lane[i].p, -lane[i].mode)
                    for pad in zone
                    for lane in lanes
                )
                for zone in goals
            )

        k = len(lanes[0]) - 1
        while k > 0 and in_tail(k - 1):
            k -= 1
        if k > 0 and in_tail(k):
            entry = (lanes[0][k - 1].t + lanes[0][k].t) / 2
            factor = max(1, (note.critical_moment - note.shoot_moment) / (TPS * entry))
            lanes = [[f._replace(t=f.t * factor) for f in lane] for lane in lanes]
            offset *= factor
    for frames in lanes:
        frames.append(Frame(offset + 0.012 * rate, frames[-1].p))
    return lanes


def press(p, mode, duration):
    return [Frame(0, p, mode), Frame(duration, p)]


class Planner:
    def __init__(self, tasks, rate, outer=(), shifts=None, strategy=0):
        self.rate = rate
        self.tasks = tasks
        self.outer = outer
        self.shifts = shifts or {}
        self.strategy = strategy
        self.precontact = {}
        self.relays, self.brisk = {}, {}
        first = min((t for t, _ in tasks), default=0) - 2 * rate
        self.tracks = [[Frame(first, p)] for p in REST]
        self.slides = {}
        shared = {}
        same_beat = {}
        self.chords = {}
        ring_times = {k: [] for k in range(1, 9)}
        for t, n in tasks:
            if isinstance(n, (SimaiTap, SimaiHold)):
                ring_times[n.idx].append(t)
            if isinstance(n, SimaiSlideChain):
                shared.setdefault((round(t, 6), n.start), []).append(n)
            if hasattr(n, "pad") and not hasattr(n, "duration"):
                same_beat.setdefault(round(t, 6), {}).setdefault(n.pad, []).append(n)
        for notes in same_beat.values():
            # A palm can bridge adjacent screen zones. Check actual pad edges,
            # including unintended contacts, again during the judgement pass.
            for pad, members in notes.items():
                variants = []
                for other in notes:
                    if other == pad:
                        continue
                    center = (pad.vec + other.vec) / 2
                    radius = max(
                        12,
                        ceil(abs(other.vec - center) - min(pad.radius, other.radius))
                        + 3,
                    )
                    if radius <= 42:
                        variants.append((center, -radius))
                for n in members:
                    self.chords[n] = variants
        spread = {}
        for pair in shared.values():
            if len(pair) == 2:
                a, b = (slide_points(n.shapes[0])[0] for n in pair)
                d = a[len(a) // 4] - b[len(b) // 4]
                if abs(d) > 1:
                    spread[pair[0]] = 29 * d / abs(d)
                    spread[pair[1]] = -spread[pair[0]]
        # Index per-pad slide occupancy so a ring press can stay outside a
        # sensitive screen zone, even if the other hand has a shorter route in.
        self.hazards = {pad: [] for pad in Pad}
        for t, n in tasks:
            if isinstance(n, (SimaiSlideChain, SimaiWifi)):
                self.slides[n] = slide_strokes(n, rate, spread.get(n))
                if isinstance(n, SimaiSlideChain):
                    self.brisk[n] = slide_strokes(n, rate, spread.get(n), True)
                    exchange = handover(n, self.slides[n][0], rate)
                    if exchange:
                        first, split, second = exchange
                        self.relays[n] = [first]
                        tail = Continuation(n, t + split)
                        self.slides[tail] = [second]
                info = n.info if isinstance(n, SimaiWifi) else n.segment_infos[-1]
                end_pad = Pad(info.end % 8)
                self.hazards[end_pad].append(
                    (n.available_moment / TPS, n.critical_moment / TPS)
                )
                self.hazards[Pad(n.start % 8)].append(
                    (t - 0.13, t + TAP_AVAILABLE / TPS)
                )
                upcoming = ring_times[n.start]
                j = bisect_right(upcoming, t + 0.018)
                if j < len(upcoming) and upcoming[j] - t < TAP_AVAILABLE / TPS:
                    self.precontact[n] = upcoming[j] - TAP_AVAILABLE / TPS - 0.012
        for pad, spans in self.hazards.items():
            merged = []
            for a, b in sorted(spans):
                if merged and a <= merged[-1][1]:
                    merged[-1] = (merged[-1][0], max(b, merged[-1][1]))
                else:
                    merged.append((a, b))
            self.hazards[pad] = merged
        self.tasks = sorted(
            tasks + [(n.split, n) for n in self.slides if isinstance(n, Continuation)],
            key=lambda task: task[0],
        )
        self.following = {}
        if strategy >= 6:
            for i, (t, n) in enumerate(self.tasks):
                upcoming = []
                for when, other in self.tasks[i + 1 : i + 8]:
                    if when - t > 0.43 * rate:
                        break
                    pad = getattr(other, "pad", None)
                    if pad is not None:
                        upcoming.append((when, pad.vec))
                self.following[n] = upcoming

    def reach_cost(self, n, additions):
        ends = [
            additions[h][-1] if h in additions else self.tracks[h][-1] for h in (0, 1)
        ]
        previous_time, previous = None, None
        cost = 0
        for when, p in self.following.get(n, ()):
            pressure = []
            for f in ends:
                distance = max(0, abs(p - f.p) - 65)
                ramp = min(SPEED / ACCEL, sqrt(distance / ACCEL))
                travel = ramp + distance / max(1, ACCEL * ramp)
                pressure.append(max(0, travel - (when - f.t) / self.rate - 0.035))
            if (
                previous_time is not None
                and abs(when - previous_time) < 0.001
                and abs(p - previous[0]) > 145
            ):
                cost += (
                    min(previous[1][0] + pressure[1], previous[1][1] + pressure[0])
                    * 1450
                )
            else:
                cost += min(pressure) * 750
            previous_time, previous = when, (p, pressure)
        return cost

    def choices(self, t, n, variant):
        rate = self.rate
        if isinstance(n, Continuation) or variant == "relay":
            return [
                (
                    self.slides[n] if isinstance(n, Continuation) else self.relays[n],
                    t,
                    0,
                )
            ]
        if variant == "brisk":
            lanes = self.brisk[n]
            elapsed = lanes[0][-2].t
            # Start or finish ahead of the guide if another note needs the hand.
            goal = n.critical_moment / TPS
            start = max(n.available_moment / TPS + 0.01, goal - elapsed)
            return [
                (lanes, max(n.available_moment / TPS + 0.01, start + offset), cost)
                for offset, cost in ((-0.10, 44), (0, 35), (0.08, 46), (0.15, 62))
            ]
        if n in self.slides:
            lanes = self.slides[n]
            extra = max(0, lanes[0][-2].t - (n.end_moment / TPS - t))
            if extra > 0.34:
                return []
            early = min(0.11, extra / 2, t - n.available_moment / TPS)
            t += self.shifts.get(n, 0)
            options = [
                (lanes, t - early, 0),
                (lanes, t - early + 0.032, 20),
                (lanes, t - early + 0.085, 40),
            ]
            if n in self.precontact:
                down = self.precontact[n]
                lead = t - early - down
                if lead > 0:
                    # Enter A before the later ring note's early window. Keeping
                    # contact through launch avoids generating another A down.
                    held = [
                        [Frame(0, lane[0].p, lane[0].mode)]
                        + [Frame(f.t + lead, f.p, f.mode) for f in lane]
                        for lane in lanes
                    ]
                    options.insert(0, (held, down, -100))
            return options
        if isinstance(n, (SimaiTouchGroup, TouchGrip)):
            centers = [(n.center, -max(10, ceil(n.radius)))]
            duration = 0.021 * rate
        else:
            ring = isinstance(n, (SimaiTap, SimaiHold))
            radius = (10, 22, 32, 16, 38)[self.strategy % 5] if ring else 10
            centers = [(n.pad.vec, -radius)]
            if ring:
                centers.append((n.pad.unitvec * 253, n.idx))
            if self.strategy and not (n in self.outer):
                # A compact inner-screen stroke frees arm travel in a dense
                # phrase. The verifier checks every other pad it brushes.
                radius = (48, 64, 78, 82)[self.strategy % 4]
                inset = min(abs(n.pad.vec), n.pad.radius + radius - 6)
                centers.append((n.pad.vec - n.pad.unitvec * inset, -radius))
            centers.extend(self.chords.get(n, ()))
            duration = max(0.021 * rate, getattr(n, "duration", 0) / TPS - 0.195)
        options = []
        for p, mode in centers:
            if mode < 0 and n in self.outer:
                continue
            penalty = -45 if (p, mode) in self.chords.get(n, ()) else 0
            if hasattr(n, "pad") and mode < 0:
                spans = self.hazards[n.pad]
                idx = bisect_right(spans, t + duration, key=lambda s: s[0]) - 1
                if idx >= 0 and spans[idx][1] >= t:
                    penalty = 280
            delays = (
                (0, 0.011, -0.011, 0.038, -0.038)
                if isinstance(n, (SimaiTap, SimaiHold))
                else (0, 0.04, -0.04)
            )
            for delay in delays:
                options.append(
                    (
                        [
                            press(
                                p,
                                mode,
                                (
                                    max(0.017 * rate, duration - delay)
                                    if hasattr(n, "duration")
                                    else duration
                                ),
                            )
                        ],
                        round((t + delay) * 60) / 60 - 1e-8,
                        penalty + abs(delay) * 1100,
                    )
                )
        return options

    def already_pressed(self, t, n):
        if not isinstance(n, SimaiTap) and (
            not hasattr(n, "pad") or hasattr(n, "duration")
        ):
            return False
        # A fresh swipe entering A on the beat can serve a tap and a slide.
        # The final judge still decides which pending note consumes that edge.
        for track in self.tracks:
            i = index_at(track, t + 0.012)
            for frame in reversed(track[max(0, i - 2) : i + 1]):
                if (
                    frame.mode < 0
                    and abs(frame.t - t) <= 0.012
                    and n.pad.check(frame.p, -frame.mode)
                ):
                    j = index_at(track, frame.t - 0.016)
                    if track[j].mode >= 0 or not n.pad.check(
                        position(track, j, frame.t - 0.016), -track[j].mode
                    ):
                        return True
        return False

    def place(self, t, n, target, hand, variant="normal"):
        # Test exact contacts first, then try a short lateral detour if blocked.
        best = None
        if self.already_pressed(t, n):
            return 0
        owner = n.slide if isinstance(n, Continuation) else n
        options = self.choices(t, n, variant)
        for detour in (False, True):
            for lanes, start, penalty in options:
                assignment = (hand,) if len(lanes) == 1 else (hand, 1 - hand)
                additions = {}
                cost = penalty
                for h, lane in zip(assignment, lanes):
                    prev = self.tracks[h][-1]
                    p = lane[0].p
                    if len(lane) == 2 and any(
                        f.mode and f.t > start - 0.054 * self.rate
                        for f in self.tracks[h][-2:]
                    ):
                        break
                    if (
                        len(lane) == 2
                        and hasattr(n, "pad")
                        and (lane[0].p == n.pad.vec or lane[0].mode > 0)
                    ):
                        # Place the fingertip inside the same pad/button at the
                        # reachable edge nearest this hand, not only its centre.
                        delta = prev.p - p
                        if lane[0].mode > 0:
                            tangent = 1j * n.pad.unitvec
                            p += tangent * max(-22, min(22, dot(delta, tangent)))
                        elif abs(delta) > 0:
                            p += (
                                delta
                                / abs(delta)
                                * min(n.pad.radius - lane[0].mode - 4, abs(delta))
                            )
                        lane = press(p, lane[0].mode, lane[-1].t)
                    if any(abs(f.p - SHOULDER[h]) > 600 for f in lane):
                        break
                    via = None
                    if detour:
                        via = (p + prev.p) / 2 + (-54 if h == 0 else 54) + 22j
                        if abs(via) > 260:
                            via *= 260 / abs(via)
                    travel = approach(prev, start, p, self.rate, via)
                    if travel is None:
                        break
                    end = lane[-1].p
                    side = -1 if h == 0 else 1
                    cost += (
                        abs(p - prev.p)
                        + max(0, -side * p.real)
                        * (0.12, 0.35, 0, 0.65)[self.strategy % 4]
                    )
                    if lane[0].mode > 0:
                        cost += (0, 40, -35, -80, 15, -140)[self.strategy % 6]
                    recovery = (start - prev.t) / self.rate
                    # At comfortable intervals keep the nearby hand. When its
                    # recovery interval shrinks, a rested hand can win even
                    # after paying for the cross-body reach or an outer press.
                    cost += max(0, 0.15 - recovery) * 350
                    if len(lane) == 2:
                        cost += 170 * (max(0, 0.105 - recovery) / 0.105) ** 2
                    if target is not None and len(assignment) == 1:
                        other = self.tracks[1 - h][-1]
                        cost += 0.23 * min(abs(end - target), abs(other.p - target))
                    additions[h] = travel + [
                        Frame(
                            start + f.t,
                            f.p,
                            f.mode,
                            owner if f.mode else None,
                            variant == "relay",
                        )
                        for f in lane
                    ]
                if len(additions) == len(lanes) and self.following:
                    cost += self.reach_cost(n, additions)
                if len(additions) != len(lanes) or (best and cost >= best[0]):
                    continue
                sizes = [len(track) for track in self.tracks]
                for h, frames in additions.items():
                    self.tracks[h].extend(frames)
                first = min(fs[0].t for fs in additions.values()) - 1e-8
                ok = safe(*self.tracks, first)
                if not ok and len(additions) == 1:
                    # An unused hand may clear the other arm's stroke.
                    idle = 1 - assignment[0]
                    parked = self.tracks[idle][-1]
                    sign = -1 if idle == 0 else 1
                    for rest in (REST[idle], sign * 207 + 113j, sign * 177 + 178j):
                        if abs(rest - parked.p) < 5:
                            continue
                        retreat = approach(parked, start, rest, self.rate)
                        if retreat is None:
                            continue
                        retreat.append(Frame(start, rest))
                        self.tracks[idle].extend(retreat)
                        ok = safe(*self.tracks, min(first, retreat[0].t - 1e-8))
                        if ok:
                            additions[idle] = retreat
                            cost += 0.35 * abs(rest - parked.p)
                            break
                        del self.tracks[idle][sizes[idle] :]
                for track, size in zip(self.tracks, sizes):
                    del track[size:]
                if ok and (not best or cost < best[0]):
                    best = (cost, additions)
            if best:
                for h, frames in best[1].items():
                    self.tracks[h].extend(frames)
                return best[0]
        return None

    def run(self):
        # Search several attacks together: a slightly longer left-hand reach now
        # can leave the right hand available for the following hold or chord.
        width = (
            (5 if not self.strategy else 9 + self.strategy % 5)
            if len(self.tasks) < 3000
            else 2
        )
        i = 0
        while i < len(self.tasks):
            report_progress()
            end = min(i + 8 + self.strategy % 9, len(self.tasks))
            while (
                end < len(self.tasks)
                and abs(self.tasks[end][0] - self.tasks[end - 1][0]) < 1e-6
                and end - i < 24
            ):
                end += 1
            base = [len(track) for track in self.tracks]
            beam = [(0.0, [[], []])]
            for j in range(i, end):
                t, n = self.tasks[j]
                upcoming = self.tasks[j + 1][1] if j + 1 < len(self.tasks) else None
                target = getattr(getattr(upcoming, "pad", None), "vec", None)
                states = {}
                for score, suffix in beam:
                    for track, tail in zip(self.tracks, suffix):
                        track.extend(tail)
                    checkpoint = [len(track) for track in self.tracks]
                    variants = ["normal"]
                    if n in self.relays:
                        variants.append("relay")
                    if n in self.brisk:
                        variants.append("brisk")
                    hands = (0, 1)
                    if isinstance(n, Continuation):
                        hands = tuple(
                            1 - h
                            for h, track in enumerate(self.tracks)
                            if (f := track[index_at(track, t)]).handing_over
                            and f.owner is n.slide
                        )
                    actions = [(h, variant) for h in hands for variant in variants] + [
                        (None, "skip")
                    ]
                    for hand, variant in actions:
                        if hand is None:
                            value = score
                        else:
                            effort = self.place(t, n, target, hand, variant)
                            if effort is None:
                                continue
                            weight = (
                                1.6
                                if n in self.slides
                                else (
                                    1.45
                                    if hasattr(n, "duration")
                                    else (
                                        len(n.children)
                                        if isinstance(n, (SimaiTouchGroup, TouchGrip))
                                        else 1
                                    )
                                )
                            )
                            if variant == "relay":
                                weight = 1.6
                            elif isinstance(n, Continuation):
                                weight = 0
                            value = score + 10000 * weight - effort
                        if isinstance(n, Continuation) and hands and hand is None:
                            value -= 16000
                        state = tuple(
                            (
                                round(track[-1].t, 5),
                                round(track[-1].p.real),
                                round(track[-1].p.imag),
                                track[-2].mode if len(track) > 1 else 0,
                            )
                            for track in self.tracks
                        )
                        if state not in states or value > states[state][0]:
                            states[state] = value, [
                                track[k:] for track, k in zip(self.tracks, base)
                            ]
                        for track, k in zip(self.tracks, checkpoint):
                            del track[k:]
                    for track, k in zip(self.tracks, base):
                        del track[k:]
                beam = sorted(states.values(), key=lambda item: -item[0])[:width]
            for track, tail in zip(self.tracks, beam[0][1]):
                track.extend(tail)
            i = end
        return self.tracks


def verify(notes, refs, rows, tracks, details=None):
    """Feed independent hardware buttons and rising screen-pad edges to the local judge."""
    # Judge objects have mutable cursors. Fork only judgement state so that a
    # corrective pass sees exactly the same original chart and sensor geometry.
    copies = {}

    def fresh(n):
        if n in copies:
            return copies[n]
        clone = copies[n] = copy(n)
        if isinstance(n, (SimaiTouch, SimaiTouchHold)):
            # Touch has a nine-frame early window and an eighteen-frame late
            # window. The diagnostic engine normally expires it at CP's end.
            def expire(now, state, released):
                if (
                    clone.judge == JudgeResult.Not_Yet
                    and now - clone.moment > TPS * 0.3
                ):
                    clone.judge, clone.judge_moment = JudgeResult.Bad, now

            clone.update = expire
        if isinstance(n, (SimaiSlideChain, SimaiWifi)):
            clone.overlap_releases = False
            clone.area_judge_actions = deepcopy(n.area_judge_actions)
            clone.available_moment = clone.moment - 0.1 * TPS
        if isinstance(n, SimaiWifi):
            clone.cur_area_idxes = n.cur_area_idxes.copy()
            clone.pressing = n.pressing.copy()
            clone.lane_finished = n.lane_finished.copy()
        if isinstance(n, SimaiTouchGroup):
            clone.children = tuple(fresh(child) for child in n.children)
        return clone

    pending = sorted(map(fresh, notes), key=lambda n: n.moment)
    active = []
    pointer = 0
    step = TPS // 60
    tick = floor((pending[0].moment - 30) / step) * step if pending else 0
    indices = [index_at(track, tick / TPS) for track in tracks]
    last_buttons, last_screen = set(), set()
    pads = [(p, p.vec, p.radius) for p in Pad]
    state = dict.fromkeys(Pad)
    released = state.copy()
    sustained, gaps, observed = {}, {}, {}
    paths = {}
    while pointer < len(pending) or active:
        while pointer < len(pending) and pending[pointer].moment - 30 <= tick:
            active.append(pending[pointer])
            pointer += 1
        sources, button_sources = {}, {}
        seconds = tick / TPS
        for h, track in enumerate(tracks):
            i = indices[h]
            while i + 1 < len(track) and track[i + 1].t <= seconds:
                i += 1
            indices[h] = i
            mode = track[i].mode
            if mode > 0:
                pad = outer_pad(position(track, i, seconds))
                if pad is not None:
                    button_sources[pad] = track[i].owner
            elif mode < 0:
                center = position(track, i, seconds)
                for p, xy, r in pads:
                    if abs(center - xy) <= r - mode:
                        sources[p] = track[i].owner
        buttons, screen = set(button_sources), set(sources)
        for pad in last_screen - screen:
            released[pad] = state[pad]
            state[pad] = None
        state.update(sources)
        for is_button, edges in (
            (True, buttons - last_buttons),
            (False, screen - last_screen),
        ):
            for pad in sorted(edges, key=lambda p: p.value):
                for n in active:
                    if is_button and not isinstance(n, (SimaiTap, SimaiHold)):
                        continue
                    late_limit = (
                        0.3
                        if isinstance(n, (SimaiTouch, SimaiTouchHold, SimaiTouchGroup))
                        else 0.15
                    ) * TPS
                    if tick <= n.moment + late_limit + 1e-8 and n.on_pad_down(
                        tick, pad, (button_sources if is_button else sources)[pad]
                    ):
                        break
        remaining = []
        for n in active:
            slide = isinstance(n, (SimaiSlideChain, SimaiWifi))
            if slide and tick > n.end_moment + 0.55 * TPS:
                n.judge, n.judge_moment = JudgeResult.Bad, tick
            else:
                n.update(tick, state, released)
            if slide and details is not None:
                if isinstance(n, SimaiWifi):
                    cursors = [
                        n.info.arrow_segments[index] / n.info.total_arrow_count
                        for index in n.cur_area_idxes
                    ]
                else:
                    # A permitted skip can jump across the shared pad between
                    # two connected strokes without pressing the partition.
                    part = min(
                        len(n.segment_infos) - 1,
                        max(
                            n.cur_segment_idx,
                            bisect_left(n.segment_idx_bias, n.cur_area_idx) - 1,
                        ),
                    )
                    info = n.segment_infos[part]
                    index = n.cur_area_idx - n.segment_idx_bias[part]
                    cursors = [
                        part + info.arrow_segments[index] / info.total_arrow_count
                    ]
                lanes = paths.setdefault(n, [[] for _ in cursors])
                for cursor, events in zip(cursors, lanes):
                    if cursor > (events[-1][1] if events else 0):
                        events.append([round(seconds, 6), cursor])
            if isinstance(n, (SimaiHold, SimaiTouchHold)):
                head = 0.25 if isinstance(n, SimaiTouchHold) else 0.1
                if n.moment + head * TPS <= tick < n.end_moment - 0.2 * TPS:
                    observed[n] = observed.get(n, 0) + 1
                    held = n.pad in screen or (
                        isinstance(n, SimaiHold) and n.pad in buttons
                    )
                    gap = 0 if held else gaps.get(n, 0) + 1
                    gaps[n] = gap
                    if gap >= 3:
                        sustained[n] = sustained.get(n, 0) + (3 if gap == 3 else 1)
            if isinstance(n, SimaiTouchGroup):
                pending_note = not n.finish(tick)
            else:
                pending_note = n.judge == JudgeResult.Not_Yet or (
                    hasattr(n, "pad") and not n.finish(tick)
                )
            if pending_note:
                remaining.append(n)
        active = remaining
        for pad in last_screen - screen:
            released[pad] = None
        last_screen, last_buttons = screen, buttons
        tick += step
    results, outer, shifts = [], set(), {}
    grades, judged, directions, progress = [], [], [], {}
    for index, (original, row) in enumerate(zip(refs, rows)):
        n = copies[original]
        delta = (n.judge_moment - getattr(n, "critical_moment", n.moment)) * 60 / TPS
        direction = -1 if delta < 0 else 1
        if isinstance(n, (SimaiSlideChain, SimaiWifi)):
            complete = (
                all(n.lane_finished) and n.pad_c_passed
                if isinstance(n, SimaiWifi)
                else n.cur_area_idx >= n.total_area_num
            )
            if not complete:
                left = n.total_area_num - (
                    min(n.cur_area_idxes)
                    if isinstance(n, SimaiWifi)
                    else n.cur_area_idx
                )
                grade = 6 if left == 1 else 7
            elif n.judge == JudgeResult.Critical or -17 <= delta <= -14:
                grade = 0
            elif delta < 0:
                grade = (
                    3
                    if delta >= -21
                    else 4 if delta >= -25 else 5 if delta >= -29 else 6
                )
            else:
                grade = 4 if delta <= 19 else 5 if delta <= 23 else 6
            if details is not None:
                progress[index] = paths[n]
        else:
            touch = isinstance(n, (SimaiTouch, SimaiTouchHold))
            limits = (9, 10.5, 12, 13, 14, 15, 18) if touch else (1, 2, 3, 4, 5, 6, 9)
            grade = next(
                (i for i, limit in enumerate(limits) if abs(delta) <= limit + 1e-8), 7
            )
            if row.get("ex") and n.judge_action is not None:
                grade = 0
            if observed.get(n):
                head_grade = grade
                fraction = 1 - sustained.get(n, 0) / observed[n]
                if fraction >= 0.67:
                    grade = (
                        (0 if fraction == 1 else 1)
                        if grade == 0
                        else 1 if grade <= 2 else 3 if grade <= 6 else 6
                    )
                elif fraction >= 0.33:
                    grade = 3 if grade < 6 else 6
                elif fraction >= 0.05 or grade < 7:
                    grade = 6
                if grade != head_grade and head_grade in (0, 7):
                    direction = 1
        success = grade <= 2
        grades.append(grade)
        directions.append(direction if 0 < grade < 7 else 0)
        judged.append(round(n.judge_moment / TPS, 6))
        if not success:
            results.append(None)
            source = n.judge_action
            if source is not None and not success:
                if isinstance(source, (SimaiHold, SimaiTap)) and source is not original:
                    outer.add(source)
                elif isinstance(source, (SimaiSlideChain, SimaiWifi)):
                    ideal = getattr(n, "critical_moment", n.moment)
                    delta = (ideal - n.judge_moment) / TPS
                    shifts[source] = max(-0.07, min(0.09, delta))
        else:
            hit = round(n.judge_moment / TPS, 6)
            results.append(hit)
    if details is not None:
        details.update(
            grades=grades, judged=judged, directions=directions, progress=progress
        )
    return results, outer, shifts


def route_into_gap(track, before, after, gesture, rate):
    while before and not track[before - 1].mode:
        before -= 1
    while after < len(track) and not track[after].mode:
        after += 1
    first, last = gesture[0], gesture[-1]
    lead = approach(track[before], first.t, first.p, rate)
    leave = (
        approach(last, track[after].t, track[after].p, rate)
        if after < len(track)
        else []
    )
    if lead is None or leave is None:
        return None
    return track[: before + 1] + lead + gesture + leave + track[after:]


def exchange_crossing_slides(tracks, objects, refs, rows, rate, results):
    """Try a natural relay on cross-body slow strokes using both actual idle gaps."""
    for n in refs:
        if (
            not isinstance(n, SimaiSlideChain)
            or (n.end_moment - n.shoot_moment) / TPS < 0.52 * rate
        ):
            continue
        for h, track in enumerate(tracks):
            # A brisk stroke may begin up to one tail window before the guide.
            i = index_at(track, n.moment / TPS - 0.2)
            while (
                i < len(track)
                and track[i].t <= n.end_moment / TPS
                and track[i].owner is not n
            ):
                i += 1
            if i == len(track) or track[i].owner is not n:
                continue
            j = i + 1
            while j < len(track) and track[j].owner is n:
                j += 1
            if j == len(track) or any(f.handing_over for f in track[i:j]):
                continue
            side = 1 if h == 0 else -1
            if (track[j].p.real - track[i].p.real) * side < 80 or track[
                j
            ].p.real * side < 30:
                continue
            start = track[i].t
            lane = [Frame(f.t - start, f.p, f.mode) for f in track[i : j + 1]]
            exchange = handover(n, lane, rate)
            if not exchange:
                continue
            first, split, second = exchange
            other = tracks[1 - h]
            k = index_at(other, start + split)
            if other[k].mode:
                continue

            def stamp(lane, offset, relay=False):
                return [
                    Frame(
                        start + offset + f.t,
                        f.p,
                        f.mode,
                        n if f.mode else None,
                        relay and bool(f.mode),
                    )
                    for f in lane
                ]

            receiving = route_into_gap(other, k, k + 1, stamp(second, split), rate)
            if not receiving:
                continue
            giving = route_into_gap(track, i - 1, j + 1, stamp(first, 0, True), rate)
            if not giving:
                continue
            candidate = [giving, receiving] if h == 0 else [receiving, giving]
            if not safe(*candidate, min(tr[0].t for tr in candidate)):
                continue
            updated = verify(objects, refs, rows, candidate)[0]
            if updated[refs.index(n)] is not None and all(
                a is None or b is not None for a, b in zip(results, updated)
            ):
                tracks, results = candidate, updated
                break
    return tracks


def make_plan(objects, ordered, rate):
    tasks = []
    for n in objects:
        parts = (n,)
        if isinstance(n, SimaiTouchGroup):
            spans = touch_spans(tuple(dict.fromkeys(c.pad for c in n.children)))
            parts = [
                TouchGrip(center, r, tuple(c for c in n.children if c.pad in pads))
                for pads, center, r in spans
            ]
        for part in parts:
            t = getattr(n, "shoot_moment", n.moment) / TPS
            tasks.append((t, part))
    tasks.sort(
        key=lambda entry: (entry[0], -getattr(entry[1], "end_moment", entry[0] * TPS))
    )
    refs = [n for row, n in ordered]
    rows = [row for row, n in ordered]
    from hand_search import solve

    tracks = solve(objects, refs, rows, tasks, rate)
    details = {}
    results, _, _ = verify(objects, refs, rows, tracks, details)
    return dict(
        tracks=[[[f.t, f.p.real, f.p.imag, f.mode] for f in track] for track in tracks],
        results=results,
        rate=rate,
        **details,
    )
