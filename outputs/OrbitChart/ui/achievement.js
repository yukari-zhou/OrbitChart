"use strict";
const Achievement = (() => {
  // Result categories, in display order. Each judgement belongs to exactly one.
  const types = [
    ["tap", "TAP", 1],
    ["hold", "HOLD", 2],
    ["touch", "TOUCH", 1],
    ["slide", "SLIDE", 3],
    ["break", "BREAK", 5],
  ];
  const index = new Map(types.map(([kind], i) => [kind, i]));
  index.set("star", index.get("tap"));
  index.set("touchhold", index.get("hold"));

  function prepare(chart, hands = null) {
    let total = 0,
      totalBreaks = 0;
    const totals = new Uint32Array(types.length);
    const events = chart.notes
      .map((n, i) => {
        const kind = index.get(n.br ? "break" : n.kind);
        const units = types[kind][2];
        const bonus = n.br ? 1 : 0;
        total += units;
        totalBreaks += bonus;
        totals[kind]++;
        const grade = hands?.grades[i] ?? 0;
        const atEnd =
          n.kind === "hold" || n.kind === "touchhold" || n.kind === "slide";
        return {
          time: hands ? hands.scoreTimes[i] : atEnd ? n.end : n.t,
          units:
            units *
            (n.br ? [10, 10, 10, 8, 6, 5, 4, 0] : [10, 10, 10, 8, 8, 8, 5, 0])[
              grade
            ],
          bonus: bonus * [100, 75, 50, 40, 40, 40, 30, 0][grade],
          perfect: grade <= 2,
          kind,
        };
      })
      .filter(Boolean);
    events.sort((a, b) => a.time - b.time);

    const times = [],
      values = [];
    const earnedCounts = new Uint32Array(types.length);
    // Row zero holds the initial counters. Chords share one completed row.
    const counts = new Uint32Array((events.length + 1) * types.length);
    const bonusDivisor = Math.max(1, totalBreaks);
    let earned = 0,
      earnedBreaks = 0;
    for (let i = 0; i < events.length; i++) {
      const event = events[i];
      earned += event.units;
      earnedBreaks += event.bonus;
      if (event.perfect) earnedCounts[event.kind]++;
      if (events[i + 1]?.time === event.time) continue;
      // Sum both fractions before truncation. Products are safe integers under
      // the parser's limit of 30,000 notes, including on an all-Break chart.
      const numerator = 1000 * earned * bonusDivisor + earnedBreaks * total;
      const fixed = Math.floor((100 * numerator) / (total * bonusDivisor));
      times.push(event.time);
      values.push(fixed / 10000);
      counts.set(earnedCounts, times.length * types.length);
    }
    return { times, values, counts, totals };
  }

  function indexAt(score, time) {
    let lo = 0,
      hi = score.times.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (score.times[mid] <= time) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  }

  function at(score, time) {
    return score.values[indexAt(score, time) - 1] ?? 0;
  }

  return { prepare, at, indexAt, types };
})();
