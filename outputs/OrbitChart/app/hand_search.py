"""Local trajectory search driven by sensor judgements, in chart seconds."""

from bisect import bisect_left, bisect_right
from copy import copy
from math import ceil, inf, pi
from cmath import phase, rect

from hands import (
    Frame,
    Pad,
    Planner,
    SimaiHold,
    SimaiSlideChain,
    SimaiTap,
    SimaiTouch,
    TouchGrip,
    touch_spans,
    SimaiWifi,
    SPEED,
    SHOULDER,
    TPS,
    approach,
    exchange_crossing_slides,
    index_at,
    position,
    report_progress,
    safe,
    slide_strokes,
    verify,
)

SLIDES = (SimaiSlideChain, SimaiWifi)


def cluster(tasks, span, reverse=False):
    # Compare a compact palm chord with a sweep when successive attacks are
    # close enough to share a hardware frame inside both Perfect windows.
    result = []
    used = set()
    order = range(len(tasks) - 1, -1, -1) if reverse else range(len(tasks))
    for i in order:
        if i in used:
            continue
        t, n = tasks[i]
        if not isinstance(n, (SimaiTap, SimaiTouch)):
            result.append((t, n))
            continue
        group = [(t, n)]
        for j in (
            range(i - 1, max(-1, i - 10), -1)
            if reverse
            else range(i + 1, min(len(tasks), i + 10))
        ):
            u, m = tasks[j]
            if abs(u - t) > span:
                break
            if (
                j in used
                or not isinstance(m, (SimaiTap, SimaiTouch))
                or any(c.pad == m.pad for _, c in group)
            ):
                continue
            pads = tuple(c.pad for _, c in group) + (m.pad,)
            hulls = touch_spans(pads)
            if len(hulls) == 1:
                group.append((u, m))
                used.add(j)
        if len(group) == 1:
            result.append((t, n))
            continue
        _, p, r = touch_spans(tuple(c.pad for _, c in group))[0]
        center = (min(k for k, _ in group) + max(k for k, _ in group)) / 2
        result.append(
            (
                round(center * 60) / 60 - 0.00001,
                TouchGrip(p, r, tuple(c for _, c in group)),
            )
        )
    return sorted(result, key=lambda entry: entry[0])


def intervals(track, lo, hi):
    """Contact runs including the release frame, even if they started before lo."""
    i = index_at(track, lo)
    while i > 0 and track[i - 1].mode and track[i - 1].owner is track[i].owner:
        i -= 1
    while i < len(track) and track[i].t <= hi:
        if not track[i].mode:
            i += 1
            continue
        j = i + 1
        while j < len(track) and track[j].mode and track[j].owner is track[i].owner:
            j += 1
        if j < len(track):
            yield i, j
        i = j


def fits(frames, hand, rate):
    return all(
        abs(f.p - SHOULDER[hand]) <= 600 and -85 <= f.mode <= 8 for f in frames
    ) and all(
        b.t >= a.t and abs(b.p - a.p) * rate <= SPEED * (b.t - a.t) + 1e-6
        for a, b in zip(frames, frames[1:])
    )


def replace_gesture(tracks, hand, old, frames, rate, bend=0, lead=0):
    track = tracks[hand]
    start, end = frames[0].t, frames[-1].t
    if old:
        before, after = old[0] - 1, old[1] + 1
    else:
        before = index_at(track, start)
        if track[before].mode:
            return
        after = before + 1
    while before > 0 and not track[before - 1].mode:
        before -= 1
    while after < len(track) and not track[after].mode:
        after += 1
    if (
        before < 0
        or track[before].mode
        or start < track[before].t
        or (after < len(track) and track[after].t < end)
    ):
        return
    if not fits(frames, hand, rate):
        return

    def connect(f, when, p):
        via = None
        if bend and abs(p - f.p) > 1:
            via = (p + f.p) / 2 + 1j * (p - f.p) / abs(p - f.p) * bend
            via *= min(1, 260 / max(1, abs(via)))
        return approach(f, when, p, rate, via)

    inbound = connect(track[before], start - lead, frames[0].p)
    if inbound is None:
        return
    if lead:
        inbound.append(Frame(start - lead, frames[0].p))
    outbound = (
        connect(frames[-1], track[after].t, track[after].p)
        if after < len(track)
        else []
    )
    if outbound is None:
        return
    candidate = tracks.copy()
    candidate[hand] = track[: before + 1] + inbound + frames + outbound + track[after:]
    if safe(
        *candidate,
        track[before].t - 1e-8,
        track[after].t + 1e-8 if after < len(track) else inf,
    ):
        return candidate


def navigate(track, other, h, start, finish, rate):
    """A collision-free raised-hand transfer, including the wait at either end."""

    def clear(segment):
        pair = (other, segment) if h else (segment, other)
        return safe(*pair, segment[0].t - 1e-9, segment[-1].t)

    travel = finish.t - start.t
    if travel < 0.014 * rate:
        return
    if approach(start, finish.t, finish.p, rate) is None:
        return
    midpoint = (start.p + finish.p) / 2
    direction = (finish.p - start.p) / max(1, abs(finish.p - start.p))
    waypoints = [None, complex(-135 if h == 0 else 135, 110)]
    waypoints.extend(
        midpoint + 1j * direction * d for d in (-65, 65, -140, 140, -210, 210)
    )
    waypoints.extend(
        position(track, index_at(track, start.t + travel * u), start.t + travel * u)
        for u in (0.25, 0.5, 0.75)
    )
    for via in waypoints:
        if via is not None:
            via *= min(1, 261 / max(1, abs(via)))
        for u in (0, 0.2, 0.4, 0.65, 0.82):
            land = finish.t - travel * u
            moves = approach(start, land, finish.p, rate, via)
            if moves is None:
                continue
            segment = [start, *moves, Frame(land, finish.p), finish]
            if clear(segment):
                return segment[1:-1]
    # Preserve an existing retreat if a drawing arm blocks the direct path.
    for u in (0.25, 0.5, 0.7):
        mid = start.t + travel * u
        for via in waypoints[1:]:
            via = via * min(1, 261 / max(1, abs(via)))
            anchor = Frame(mid, via)
            inbound = approach(start, mid, via, rate)
            outbound = approach(anchor, finish.t, finish.p, rate)
            if inbound is None or outbound is None:
                continue
            segment = [start, *inbound, anchor, *outbound, finish]
            if clear(segment):
                return segment[1:-1]


def insert_around_other(tracks, h, frames, rate):
    tr, other = tracks[h], tracks[1 - h]
    start, end = frames[0].t, frames[-1].t
    i = index_at(tr, start)
    j = i + 1
    if tr[i].mode:
        return
    while i and not tr[i - 1].mode:
        i -= 1
    while j < len(tr) and not tr[j].mode:
        j += 1
    if tr[i].t >= start or (j < len(tr) and tr[j].t <= end):
        return
    pair = (other, frames) if h else (frames, other)
    if not safe(*pair, start, end):
        return
    incoming = navigate(tr, other, h, tr[i], frames[0], rate)
    if incoming is None:
        return
    outgoing = navigate(tr, other, h, frames[-1], tr[j], rate) if j < len(tr) else []
    if outgoing is None:
        return
    trial = tracks.copy()
    trial[h] = tr[: i + 1] + incoming + frames + outgoing + tr[j:]
    if safe(*trial, tr[i].t - 1e-8, tr[j].t + 1e-8 if j < len(tr) else inf):
        return trial


def connect_at(left, right, seam, rate):
    i, j = index_at(left, seam), index_at(right, seam)
    if left[i].mode or right[j].mode:
        if left[i].owner is not right[j].owner or left[i].mode != right[j].mode:
            return
        p = position(left, i, seam)
        if abs(p - position(right, j, seam)) > 1e-5:
            return
        return (
            left[: i + 1] + [left[i]._replace(t=seam, p=p)] + right[j + 1 :],
            seam,
            seam,
        )
    while i and not left[i - 1].mode:
        i -= 1
    while j < len(right) and not right[j].mode:
        j += 1
    if j == len(right):
        return left[: i + 1], left[i].t, seam
    travel = approach(left[i], right[j].t, right[j].p, rate)
    if travel is not None:
        return left[: i + 1] + travel + right[j:], left[i].t, right[j].t


def join(left, right, seam, rate):
    joined = [connect_at(a, b, seam, rate) for a, b in zip(left, right)]
    if all(joined):
        tracks = [part[0] for part in joined]
        if safe(
            *tracks,
            min(part[1] for part in joined) - 1e-8,
            max(part[2] for part in joined) + 1e-8,
        ):
            return tracks


def graft(track, donor, a, b, rate):
    """Connect one donor hand between two boundaries in the receiving hand."""
    first = connect_at(track, donor, a, rate)
    if first:
        last = connect_at(first[0], track, b, rate)
        if last:
            return last[0], first[1], last[2]


class Search:
    def __init__(self, objects, refs, rows, tasks, rate, tracks):
        self.objects, self.refs, self.rows = objects, refs, rows
        self.tasks, self.rate, self.tracks = tasks, rate, tracks
        self.strategy = 1
        self.task_times = [t for t, _ in tasks]
        self.starts = [n.moment / TPS for n in refs]
        self.ends = [getattr(n, "end_moment", n.moment) / TPS for n in refs]
        self.parents = {
            child: obj for obj in objects for child in getattr(obj, "children", (obj,))
        }
        self.details = {}
        self.alternatives = {}
        self.remember = False
        self.results = verify(objects, refs, rows, tracks, self.details)[0]

    def subset(self, indices):
        refs = [self.refs[i] for i in indices]
        parents = list(dict.fromkeys(self.parents[n] for n in refs))
        return parents, refs, [self.rows[i] for i in indices]

    def improve(self, idx, candidates, lo, hi, budget=240):
        focus = [
            i
            for i in range(len(self.refs))
            if self.starts[i] < hi + 0.4 and self.ends[i] > lo - 0.6
        ]
        local = self.subset(focus)
        baseline = verify(*local, self.tracks)[0]
        at = focus.index(idx)
        tried_losses = set()
        for tracks in candidates:
            report_progress()
            if tracks is None:
                continue
            budget -= 1
            if budget < 0:
                break
            nearby = verify(*local, tracks)[0]
            if nearby[at] is None or nearby.count(None) > baseline.count(None) + (
                2 if self.remember else 0
            ):
                continue
            lost = tuple(
                k
                for k, new, old in zip(focus, nearby, baseline)
                if new is None and old is not None
            )
            if lost and lost in tried_losses:
                continue
            tried_losses.add(lost)
            details = {}
            fresh = verify(self.objects, self.refs, self.rows, tracks, details)[0]
            if fresh[idx] is not None and fresh.count(None) < self.results.count(None):
                if not all(
                    fits(tr, h, self.rate) for h, tr in enumerate(tracks)
                ) or not safe(*tracks, min(tr[0].t for tr in tracks)):
                    continue
                self.tracks, self.results, self.details = tracks, fresh, details
                return True
            if (
                self.remember
                and fresh[idx] is not None
                and fresh.count(None) <= self.results.count(None) + 1
            ):
                displaced = tuple(
                    i
                    for i, (a, b) in enumerate(zip(fresh, self.results))
                    if a is None and b is not None
                )
                if 0 < len(displaced) <= 2:
                    bank = self.alternatives.setdefault(idx, {})
                    if displaced not in bank and len(bank) < 6:
                        bank[displaced] = tracks
        return False

    def presses(self, n, t, rich, navigate_around=False):
        slide = isinstance(n, SLIDES)
        if isinstance(n, SimaiWifi):
            pads = tuple(
                dict.fromkeys(p for lane in n.info.tri_judge_sequence for p in lane[-1])
            )
        else:
            pads = (
                sorted(n.judge_sequence[-1], key=lambda p: p.value)
                if slide
                else [n.pad]
            )
        delays = (
            (0, -0.08, 0.08, -0.16, 0.16, -0.22, 0.22)
            if slide
            else (0, -0.022, 0.022, -0.042, 0.042)
        )
        if not slide and not isinstance(n, (SimaiTap, SimaiHold)):
            delays += (0.09, -0.09, 0.14, 0.18)
        for dt in delays:
            when = t + dt
            duration = (
                max(0.021 * self.rate, getattr(n, "duration", 0) / TPS - 0.194 - dt)
                if not slide
                else 0.022 * self.rate
            )
            for hand, track in enumerate(self.tracks):
                i = index_at(track, when)
                if track[i].mode:
                    continue
                for pad in pads:
                    choices = []
                    if isinstance(n, (SimaiTap, SimaiHold)):
                        choices.append((pad.unitvec * 253, n.idx))
                    for rad in ((16, 38, 60, 83) if rich else (16, 44)):
                        if rich:
                            angles = (k * pi / 4 for k in range(8))
                            choices.extend(
                                (
                                    pad.vec + rect((rad + pad.radius - 3) * 0.8, angle),
                                    -rad,
                                )
                                for angle in angles
                            )
                        else:
                            delta = track[i].p - pad.vec
                            choices.append(
                                (
                                    pad.vec
                                    + delta
                                    / max(1, abs(delta))
                                    * min(abs(delta), pad.radius + rad - 3),
                                    -rad,
                                )
                            )
                        choices.append((pad.vec, -rad))
                    for p, mode in choices:
                        if mode < 0 and abs(p) > 249:
                            continue
                        durations = [duration]
                        if duration > 0.33:
                            head = 0.1 if isinstance(n, SimaiHold) else 0.25
                            durations.extend(
                                max(
                                    0.022 * self.rate,
                                    head
                                    - dt
                                    + (duration - head + dt) * fraction
                                    + 0.017,
                                )
                                for fraction in (0.84, 0.68)
                            )
                        for length in durations:
                            frames = [Frame(when, p, mode, n), Frame(when + length, p)]
                            if navigate_around:
                                yield insert_around_other(
                                    self.tracks, hand, frames, self.rate
                                )
                                continue
                            for bend, lead in (
                                ((0, 0), (-85, 0), (85, 0), (0, 0.07 * self.rate))
                                if rich
                                else ((0, 0),)
                            ):
                                yield replace_gesture(
                                    self.tracks,
                                    hand,
                                    None,
                                    frames,
                                    self.rate,
                                    bend,
                                    lead,
                                )

    def brush(self, idx, t):
        """Sweep a real screen contact across a pad while already in transit."""
        n, rate = self.refs[idx], self.rate
        if isinstance(n, SimaiWifi):
            pads = list(
                dict.fromkeys(p for lane in n.info.tri_judge_sequence for p in lane[-1])
            )
        elif isinstance(n, SimaiSlideChain):
            pads = sorted(n.judge_sequence[-1], key=lambda p: p.value)
        else:
            pads = [n.pad]
        early, late = (-3, 3) if isinstance(n, (SimaiTap, SimaiHold)) else (-8, 11)
        if isinstance(n, SLIDES):
            early, late = -15, 13
        ticks = sorted(
            range(ceil(t * 60 + early - 1e-8), int(t * 60 + late + 1e-8) + 1),
            key=lambda k: abs(k / 60 - t),
        )
        for tick in ticks:
            a = tick / 60 - 0.001
            for h, tr in enumerate(self.tracks):
                i = index_at(tr, a)
                p = position(tr, i, a)
                for pad in pads:
                    for rad in (20, 43, 64, 82):
                        delta = pad.vec - p
                        move = (
                            delta
                            / max(1, abs(delta))
                            * max(0, abs(delta) - pad.radius - rad + 4)
                        )
                        if abs(move) > 85:
                            continue
                        # A two-frame brush can share a hold or ride a slide.
                        # Vary the envelope only when the existing path misses.
                        width = max(0.055, abs(move) / 850) * rate
                        durations = [0.024 * rate]
                        if hasattr(n, "pad") and hasattr(n, "duration"):
                            durations.insert(
                                0, max(0.024 * rate, n.end_moment / TPS - 0.19 - a)
                            )
                        for duration in durations:
                            b = a + duration
                            lo, hi = a - width, b + width
                            begin, end = index_at(tr, lo), index_at(tr, hi) + 1
                            knots = [
                                f for f in tr[begin:end] if f.t not in (lo, a, b, hi)
                            ]
                            for time in [lo, a, b, hi]:
                                k = index_at(tr, time)
                                knots.append(
                                    tr[k]._replace(t=time, p=position(tr, k, time))
                                )
                            frames = []
                            for f in sorted(knots, key=lambda f: f.t):
                                u = max(
                                    0, min(1, (f.t - lo) / width, (hi - f.t) / width)
                                )
                                pt = f.p + move * u * u * (3 - 2 * u)
                                if a <= f.t < b:
                                    frames.append(Frame(f.t, pt, -rad, n))
                                else:
                                    frames.append(f._replace(p=pt))
                            segment = (
                                tr[max(0, begin - 1) : begin]
                                + frames
                                + tr[end : end + 1]
                            )
                            if not fits(segment, h, rate):
                                continue
                            # A displaced outer press must still lie on its key.
                            if any(
                                f.mode > 0
                                and (
                                    abs(f.p) < 229
                                    or abs(f.p - Pad(f.mode % 8).unitvec * 253) > 55
                                )
                                for f in frames
                            ):
                                continue
                            trial = self.tracks.copy()
                            trial[h] = tr[:begin] + frames + tr[end:]
                            if not abs(move) or safe(*trial, lo - 1e-8, hi + 1e-8):
                                yield trial

    def adjust(self, idx, t):
        judged = self.details["judged"][idx]
        for h, tr in enumerate(self.tracks):
            for i, j in intervals(tr, min(t, judged) - 0.42, max(t, judged) + 0.32):
                fs = tr[i : j + 1]
                owner = fs[0].owner
                if isinstance(owner, (SimaiTap, SimaiHold)):
                    mode = owner.idx if fs[0].mode < 0 else -16
                    p = owner.pad.unitvec * 253 if mode > 0 else owner.pad.vec
                    yield replace_gesture(
                        self.tracks,
                        h,
                        (i, j),
                        [f._replace(p=p, mode=mode if f.mode else 0) for f in fs],
                        self.rate,
                    )
                for shift in (-0.015, 0.015, -0.035, 0.035, -0.075, 0.075, -0.12, 0.12):
                    yield replace_gesture(
                        self.tracks,
                        h,
                        (i, j),
                        [f._replace(t=f.t + shift) for f in fs],
                        self.rate,
                    )
                if not isinstance(owner, SLIDES):
                    continue
                for scale in (1.15, 1.4, 0.9, 1.8, 0.8):
                    for shift in (0, -0.05, 0.05, -0.12, 0.12):
                        frames = [
                            f._replace(t=fs[0].t + shift + scale * (f.t - fs[0].t))
                            for f in fs
                        ]
                        yield replace_gesture(self.tracks, h, (i, j), frames, self.rate)
                for factor in (0.93, 0.86, 0.79, 1.06):
                    yield replace_gesture(
                        self.tracks,
                        h,
                        (i, j),
                        [f._replace(p=f.p * factor) for f in fs],
                        self.rate,
                    )

    def articulate(self, idx, t):
        n = self.refs[idx]
        bad = self.details["judged"][idx]
        for h, tr in enumerate(self.tracks):
            for i, j in intervals(tr, min(t, bad) - 0.55, max(t, bad) + 0.3):
                fs = tr[i : j + 1]
                owner = fs[0].owner
                if not isinstance(owner, SLIDES):
                    continue
                if fs[0].t - 0.05 <= bad <= fs[-1].t + 0.05:
                    for advance in (0.012, 0.028, 0.045, 0.07, 0.095):
                        a = bad - advance
                        for b in (
                            bad + 0.025,
                            bad + 0.055,
                            bad + 0.1,
                            t - 0.04,
                            t,
                            t + 0.04,
                            fs[-1].t + 0.12,
                            fs[-1].t + 0.22,
                        ):
                            if not fs[0].t < a < min(b, fs[-1].t):
                                continue
                            frames = [f for f in fs if f.t < a] + [
                                Frame(a, position(tr, index_at(tr, a), a))
                            ]
                            frames += [Frame(f.t, f.p) for f in fs if a < f.t < b]
                            if b < fs[-1].t:
                                frames += [
                                    Frame(
                                        b, position(tr, index_at(tr, b), b), -28, owner
                                    )
                                ] + [f for f in fs if f.t > b]
                            else:
                                frames += [
                                    Frame(b, fs[-1].p, -28, owner),
                                    Frame(b + 0.023, fs[-1].p),
                                ]
                            yield replace_gesture(
                                self.tracks, h, (i, j), frames, self.rate
                            )
                if not isinstance(n, SimaiSlideChain):
                    continue
                for pad in sorted(n.judge_sequence[-1], key=lambda p: p.value):
                    for dt in (-0.23, -0.18, -0.12, -0.08, 0, 0.08, 0.16, 0.21):
                        at = t + dt
                        if not fs[0].t < at < fs[-1].t - 0.023:
                            continue
                        p = position(tr, index_at(tr, at), at)
                        for rad in (40, 55, 70, 85):
                            delta = pad.vec - p
                            move = (
                                delta
                                / max(abs(delta), 1)
                                * max(0, abs(delta) - rad - pad.radius + 3)
                            )
                            if abs(move) > 90:
                                continue
                            for window in (0.07, 0.115, 0.16):
                                frames = sorted(
                                    fs
                                    + [
                                        Frame(at, p, -rad, owner),
                                        Frame(
                                            at + 0.023,
                                            position(
                                                tr, index_at(tr, at + 0.023), at + 0.023
                                            ),
                                            -28,
                                            owner,
                                        ),
                                    ],
                                    key=lambda f: f.t,
                                )
                                frames = [
                                    f._replace(
                                        p=f.p
                                        + move
                                        * max(
                                            0,
                                            1
                                            - max(at - f.t, f.t - at - 0.023, 0)
                                            / window,
                                        ),
                                        mode=-rad if at <= f.t < at + 0.023 else f.mode,
                                    )
                                    for f in frames
                                ]
                                yield replace_gesture(
                                    self.tracks, h, (i, j), frames, self.rate
                                )

    def runs(self, idx):
        """Find adjacent-button sweeps and repeated-key bursts in the score."""
        note = self.refs[idx]
        if not isinstance(note, SimaiTap):
            return
        near = [
            k
            for k in range(max(0, idx - 32), min(len(self.refs), idx + 33))
            if isinstance(self.refs[k], SimaiTap)
        ]
        for direction in (1, -1, 0):
            chain = [idx]
            for side in (-1, 1):
                at = idx
                for _ in range(7):
                    key = (self.refs[at].idx - 1 + side * direction) % 8 + 1
                    choices = [
                        k
                        for k in near
                        if self.refs[k].idx == key
                        and 0.025 <= side * (self.starts[k] - self.starts[at]) <= 0.18
                    ]
                    if not choices:
                        break
                    at = min(
                        choices, key=lambda k: abs(self.starts[k] - self.starts[at])
                    )
                    if side < 0:
                        chain.insert(0, at)
                    else:
                        chain.append(at)
            mid = chain.index(idx)
            for size in range(min(9, len(chain)), 2, -1):
                for begin in range(
                    max(0, mid - size + 1), min(mid, len(chain) - size) + 1
                ):
                    group = chain[begin : begin + size]
                    if direction == 0 and any(
                        self.starts[b] - self.starts[a] < 0.055 * self.rate
                        for a, b in zip(group, group[1:])
                    ):
                        continue
                    for radius in ((165, 189, 149) if direction else (172, 205, 251)):
                        mode = -18 if radius < 240 else note.idx
                        for offset in (0, 0.016, -0.016):
                            frames = []
                            if direction:
                                for a, b in zip(group, group[1:]):
                                    start = self.starts[a] + offset
                                    duration = self.starts[b] - self.starts[a]
                                    angle = phase(self.refs[a].pad.unitvec)
                                    frames.extend(
                                        Frame(
                                            start + duration * j / 6,
                                            rect(
                                                radius,
                                                angle + direction * pi / 4 * j / 6,
                                            ),
                                            mode,
                                            self.refs[a],
                                        )
                                        for j in range(6)
                                    )
                                end = self.starts[group[-1]] + offset
                                p = self.refs[group[-1]].pad.unitvec * radius
                                frames.extend(
                                    [
                                        Frame(end, p, mode, self.refs[group[-1]]),
                                        Frame(end + 0.021 * self.rate, p),
                                    ]
                                )
                            else:
                                p = note.pad.unitvec * radius
                                for k in group:
                                    at = (
                                        round((self.starts[k] + offset) * 60) / 60
                                        - 0.001
                                    )
                                    frames.extend(
                                        [
                                            Frame(at, p, mode, self.refs[k]),
                                            Frame(at + 0.022 * self.rate, p),
                                        ]
                                    )
                            for h, tr in enumerate(self.tracks):
                                active = list(
                                    intervals(
                                        tr, frames[0].t - 0.035, frames[-1].t + 0.035
                                    )
                                )
                                if any(
                                    not isinstance(tr[i].owner, SimaiTap)
                                    for i, j in active
                                ):
                                    continue
                                old = (active[0][0], active[-1][1]) if active else None
                                yield replace_gesture(
                                    self.tracks, h, old, frames, self.rate
                                )

    def phrase(self, idx, strategy):
        note = self.refs[idx]
        t = getattr(note, "shoot_moment", note.moment) / TPS
        span = 2 + (strategy % 4) * 0.55
        lo, hi = t - span, t + span
        tasks = self.tasks[
            bisect_left(self.task_times, lo - 0.7) : bisect_right(
                self.task_times, hi + 0.7
            )
        ]
        trial = Planner(tasks, self.rate, strategy=strategy).run()
        focus = [
            k
            for k in range(len(self.refs))
            if lo - 0.1
            <= getattr(self.refs[k], "shoot_moment", self.refs[k].moment) / TPS
            <= hi + 0.1
        ]
        local = self.subset(focus)
        check, outer, shifts = verify(*local, trial)
        if check[focus.index(idx)] is None and (outer or shifts):
            trial = Planner(tasks, self.rate, outer, shifts, strategy).run()
            check = verify(*local, trial)[0]
        if check[focus.index(idx)] is None:
            return
        steps = [x * 0.11 for x in range(3, ceil(span / 0.11))]
        left, right = [t - d for d in steps], [t + d for d in steps]
        if lo <= self.task_times[0]:
            left.append(self.task_times[0] - 1)
        if hi >= self.task_times[-1]:
            right.append(max(self.ends) + 1)
        for a in left:
            prefix = join(self.tracks, trial, a, self.rate)
            if prefix:
                for b in right:
                    yield join(prefix, self.tracks, b, self.rate)

    def splice(self, idx, donor, thorough=False):
        n = self.refs[idx]
        t = getattr(n, "shoot_moment", n.moment) / TPS
        stop = getattr(n, "critical_moment", n.moment) / TPS
        widths = (
            (0.12, 0.30, 0.53, 0.85, 1.4, 2.3, 3.7, 5.1)
            if thorough
            else (0.22, 0.55, 1.1, 2.1, 3.6)
        )
        variants = [[], []]
        for h, tr in enumerate(self.tracks):
            known = set()
            for a in widths:
                for b in widths:
                    part = graft(tr, donor[h], t - a, stop + b, self.rate)
                    if not part:
                        continue
                    path, lo, hi = part
                    stamp = (lo, hi)
                    if stamp in known:
                        continue
                    known.add(stamp)
                    variants[h].append(part)
        # Seams need not coincide on the two arms. One can still be holding.
        for parts in variants:
            parts.sort(key=lambda item: item[2] - item[1])
        for k in range(max(map(len, variants), default=0)):
            for h, parts in enumerate(variants):
                if k < len(parts):
                    path, lo, hi = parts[k]
                    pair = self.tracks.copy()
                    pair[h] = path
                    if safe(*pair, lo - 1e-8, hi + 1e-8):
                        yield pair
            for i, j in dict.fromkeys(
                ((k, k), (0, k), (k, 0), (k // 2, k), (k, k // 2))
            ):
                if i < len(variants[0]) and j < len(variants[1]):
                    l, lo, hi = variants[0][i]
                    r, ro, rhi = variants[1][j]
                    if safe(l, r, min(lo, ro) - 1e-8, max(hi, rhi) + 1e-8):
                        yield [l, r]

    def neighborhood(self, idx):
        """Solve the nearby obligations together before reconnecting both arms."""
        start, end = self.starts[idx], self.ends[idx]
        for strategy in (1, 4, 2, 3, 6, 8, 11, 13, 15, 18):
            margin = (2.8, 4.2, 5.5)[strategy % 3]
            focus = [
                k
                for k in range(len(self.refs))
                if start - margin <= self.starts[k] <= end + margin
            ]
            objects, refs, rows = self.subset(focus)
            tasks = self.tasks[
                bisect_left(self.task_times, start - margin - 0.6) : bisect_right(
                    self.task_times, end + margin + 0.6
                )
            ]
            if strategy % 3 == 2:
                tasks = cluster(tasks, 0.065, strategy % 2 != 0)
            donor = Planner(tasks, self.rate, strategy=strategy).run()
            local = Search(objects, refs, rows, tasks, self.rate, donor)
            middle = [focus.index(idx)] + [
                k
                for k, old in enumerate(focus)
                if old != idx and start - 1.25 <= self.starts[old] <= end + 1.25
            ]
            for k in middle:
                if local.results[k] is not None:
                    continue
                n = refs[k]
                t = getattr(n, "critical_moment", n.moment) / TPS
                for options in (
                    local.brush(k, t),
                    local.presses(n, t, False),
                    local.articulate(k, t),
                    local.adjust(k, t),
                    local.presses(n, t, False, True),
                    local.finish_slide(k),
                    local.runs(k),
                ):
                    if local.improve(
                        k, options, local.starts[k] - 0.45, local.ends[k] + 0.45, 100
                    ):
                        break
            if local.results[middle[0]] is not None and self.improve(
                idx, self.splice(idx, local.tracks, True), start - 1.5, end + 1.5, 170
            ):
                return True

    def preparatory(self, idx, t):
        """Free a hand before inserting the missing strike in the same trial."""
        original = self.tracks
        for h, tr in enumerate(original):
            for i, j in intervals(tr, t - 0.7, t + 0.32):
                fs = tr[i : j + 1]
                owner = fs[0].owner
                scales = (
                    (1, 0.82, 0.65, 1.22) if isinstance(owner, SLIDES) else (1, 0.76)
                )
                offsets = (
                    (0, -0.06, 0.06, -0.13, 0.13, -0.20, 0.20, -0.27, 0.27)
                    if isinstance(owner, SLIDES)
                    else (-0.032, 0.032, -0.05, 0.05, 0)
                )
                for scale in scales:
                    for dt in offsets:
                        if scale == 1 and dt == 0:
                            continue
                        frames = [
                            f._replace(t=fs[0].t + dt + (f.t - fs[0].t) * scale)
                            for f in fs
                        ]
                        changed = replace_gesture(
                            original, h, (i, j), frames, self.rate
                        )
                        if changed:
                            yield changed
                # Free the other arm by assigning this gesture across the body.
                idle = tr[:i] + [Frame(f.t, f.p) for f in fs] + tr[j + 1 :]
                raised = original.copy()
                raised[h] = idle
                yield raised
                moved = replace_gesture(raised, 1 - h, None, fs, self.rate)
                if moved:
                    yield moved

    def finish_slide(self, idx):
        n = self.refs[idx]
        if not isinstance(n, SLIDES):
            return
        goal = n.critical_moment / TPS
        strokes = slide_strokes(n, self.rate, None, True)
        for trim in (0, 0.25, 0.5, 0.72, 0.86):
            k = min(len(strokes[0]) - 3, int((len(strokes[0]) - 2) * trim))
            for dt in (0, -0.13, 0.12, -0.22, 0.21):
                for stretch in (1, 1.3, 1.65):
                    begin = goal + dt - (strokes[0][-2].t - strokes[0][k].t) * stretch
                    if begin < n.moment / TPS - 0.1:
                        continue
                    lanes = [
                        [
                            f._replace(
                                t=begin + (f.t - lane[k].t) * stretch,
                                owner=n if f.mode else None,
                            )
                            for f in lane[k:]
                        ]
                        for lane in strokes
                    ]
                    for h in (0, 1):
                        if len(lanes) == 1:
                            yield replace_gesture(
                                self.tracks, h, None, lanes[0], self.rate
                            )
                        else:
                            for which in (0, 1):
                                first = replace_gesture(
                                    self.tracks, h, None, lanes[which], self.rate
                                )
                                if first:
                                    yield first
                                    yield replace_gesture(
                                        first, 1 - h, None, lanes[1 - which], self.rate
                                    )

    def paired(self, idx):
        n = self.refs[idx]
        t = getattr(n, "critical_moment", n.moment) / TPS
        base = self.tracks
        wins = 0
        for trial in self.preparatory(idx, t):
            self.tracks = trial
            try:
                for candidates in (self.presses(n, t, False), self.brush(idx, t)):
                    tested = 0
                    for option in candidates:
                        if option is None:
                            continue
                        tested += 1
                        # Restore the baseline while the caller judges or accepts.
                        self.tracks = base
                        yield option
                        self.tracks = trial
                        if tested >= 12:
                            break
                    if tested:
                        wins += 1
            finally:
                if self.tracks is trial:
                    self.tracks = base
            if wins > 120:
                return

    def portfolio(self):
        # Cover a difficult phrase with other beam solutions, retaining only
        # physically connected improvements. All donors originate in this score.
        for strategy in (1, 4, 2, 6, 3, 8, 5, 10, 7, 12):
            if None not in self.results:
                return
            report_progress(f"重排难段 · {self.results.count(None)} 个未达 P")
            pending = [i for i, v in enumerate(self.results) if v is None]
            windows = []
            margin = 6 + strategy % 3 * 1.7
            for i in pending:
                a, b = self.starts[i] - margin, self.ends[i] + margin
                if windows and a < windows[-1][1]:
                    windows[-1][1] = max(windows[-1][1], b)
                    windows[-1][2].append(i)
                else:
                    windows.append([a, b, [i]])
            if strategy in (1, 4):
                windows = [(self.task_times[0] - 1, self.task_times[-1] + 1, pending)]
            for a, b, indices in windows:
                tasks = self.tasks[
                    bisect_left(self.task_times, a) : bisect_right(self.task_times, b)
                ]
                if strategy in (2, 3, 5, 7, 10, 12):
                    tasks = cluster(
                        tasks, (0.046, 0.068, 0.078)[strategy % 3], strategy % 2 == 1
                    )
                donor = Planner(tasks, self.rate, strategy=strategy).run()
                for idx in indices:
                    if self.results[idx] is None:
                        self.improve(
                            idx,
                            self.splice(idx, donor),
                            self.starts[idx] - 0.6,
                            self.ends[idx] + 0.6,
                            100,
                        )
            for idx in [i for i, g in enumerate(self.results) if g is None]:
                if self.results[idx] is not None:
                    continue
                n = self.refs[idx]
                t = getattr(n, "critical_moment", n.moment) / TPS
                self.improve(
                    idx,
                    self.brush(idx, t),
                    self.starts[idx] - 0.5,
                    self.ends[idx] + 0.5,
                    120,
                )

    def recover(self):
        for target, bank in self.alternatives.items():
            if self.results[target] is not None:
                continue
            for displaced, candidate in bank.items():
                trial = copy(self)
                trial.remember = False
                trial.tracks = candidate
                trial.details = {}
                trial.results = verify(
                    self.objects, self.refs, self.rows, candidate, trial.details
                )[0]
                if (
                    trial.results[target] is None
                    or trial.results.count(None) > self.results.count(None) + 2
                ):
                    continue
                for idx in [
                    *displaced,
                    *(
                        i
                        for i, v in enumerate(trial.results)
                        if v is None
                        and self.results[i] is not None
                        and i not in displaced
                    ),
                ]:
                    if trial.results[idx] is not None:
                        continue
                    n = self.refs[idx]
                    t = getattr(n, "critical_moment", n.moment) / TPS
                    for options in (
                        trial.presses(n, t, False),
                        trial.brush(idx, t),
                        trial.articulate(idx, t),
                        trial.runs(idx),
                        trial.presses(n, t, False, True),
                        trial.adjust(idx, t),
                        trial.presses(n, t, True),
                    ):
                        if trial.improve(
                            idx,
                            options,
                            self.starts[idx] - 0.7,
                            self.ends[idx] + 0.7,
                            150,
                        ):
                            break
                if trial.results.count(None) < self.results.count(None) and safe(
                    *trial.tracks, min(tr[0].t for tr in trial.tracks)
                ):
                    self.tracks, self.results, self.details = (
                        trial.tracks,
                        trial.results,
                        trial.details,
                    )
                    break

    def run(self):
        for stage in (
            "press",
            "brush",
            "sweep",
            "articulate",
            "adjust",
            "phrase",
            "brush",
            "navigate",
            "slide",
            "press_wide",
            "phrase",
            "adjust",
            "phrase",
            "brush",
            "articulate",
            "phrase",
        ):
            if None not in self.results:
                break
            # At an unplayable playback rate, keep the best verified performance
            # without launching a portfolio for hundreds of separate failures.
            if stage == "phrase" and self.results.count(None) > max(
                80, len(self.refs) * 0.18
            ):
                return self.tracks
            report_progress(f"复判双手 · {self.results.count(None)} 个未达 P")
            for idx in [i for i, v in enumerate(self.results) if v is None]:
                if self.results[idx] is not None:
                    continue
                n = self.refs[idx]
                t = getattr(n, "critical_moment", n.moment) / TPS
                if stage.startswith("press"):
                    options = self.presses(n, t, stage == "press_wide")
                elif stage == "brush":
                    options = self.brush(idx, t)
                elif stage == "sweep":
                    options = self.runs(idx)
                elif stage == "navigate":
                    options = self.presses(n, t, False, True)
                elif stage == "slide":
                    options = self.finish_slide(idx)
                elif stage == "phrase":
                    options = self.phrase(idx, self.strategy)
                elif stage == "articulate":
                    options = self.articulate(idx, t)
                else:
                    options = self.adjust(idx, t)
                self.improve(
                    idx,
                    options,
                    min(self.starts[idx], t) - 0.8,
                    max(self.ends[idx], t) + 0.8,
                    20 if stage == "phrase" else 320,
                )
            if stage == "phrase":
                self.strategy += 1
        self.remember = True
        self.portfolio()
        for idx in [i for i, v in enumerate(self.results) if v is None]:
            if self.results[idx] is None:
                self.improve(
                    idx, self.paired(idx), self.starts[idx] - 1, self.ends[idx] + 1, 900
                )
        self.recover()
        self.remember = False
        for idx in [i for i, v in enumerate(self.results) if v is None]:
            if self.results[idx] is None:
                self.neighborhood(idx)
        return self.tracks


def solve(objects, refs, rows, tasks, rate):
    tracks = Planner(tasks, rate).run()
    if not refs or len(tasks) > 3000:
        return tracks
    search = Search(objects, refs, rows, tasks, rate, tracks)
    tracks = search.run()
    tracks = exchange_crossing_slides(tracks, objects, refs, rows, rate, search.results)
    # Use idle time to decelerate a transfer. Stretch only raised frames;
    # contacts, swipe timing and the other arm remain constraints.
    for h, tr in enumerate(tracks):
        i = 0
        while i + 1 < len(tr):
            if tr[i].mode:
                i += 1
                continue
            j = i + 1
            while j < len(tr) and not tr[j].mode:
                j += 1
            if j == len(tr):
                break
            k = i + 1
            while k < j and abs(tr[k].p - tr[i].p) < 1e-6:
                k += 1
            depart = max(i, k - 1)
            span = tr[j].t - tr[depart].t
            earliest = tr[max(i, depart - 1)].t
            slack = tr[depart].t - earliest
            if span > 0.025 * rate and slack > 0.025 * rate:
                scale = 1 + min(0.85, slack / span, 0.24 * rate / span)
                original = tr[depart:j]
                tr[depart:j] = [
                    f._replace(t=max(earliest, tr[j].t - (tr[j].t - f.t) * scale))
                    for f in original
                ]
                if not safe(*tracks, tr[i].t - 1e-8, tr[j].t + 1e-8):
                    tr[depart:j] = original
            i = j + 1
    return tracks
