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

  function prepare(chart) {
    let total = 0,
      totalBreaks = 0;
    const events = chart.notes.map((n) => {
      const kind = index.get(n.br ? "break" : n.kind);
      const units = types[kind][2];
      const bonus = n.br ? 1 : 0;
      total += units;
      totalBreaks += bonus;
      const atEnd =
        n.kind === "hold" || n.kind === "touchhold" || n.kind === "slide";
      return {
        time: atEnd ? n.end : n.t,
        units,
        bonus,
        kind,
      };
    });
    events.sort((a, b) => a.time - b.time);

    const times = [],
      values = [];
    const totals = new Uint32Array(types.length);
    // Row zero holds the initial counters. Chords share one completed row.
    const counts = new Uint32Array((events.length + 1) * types.length);
    const bonusDivisor = Math.max(1, totalBreaks);
    let earned = 0,
      earnedBreaks = 0;
    for (let i = 0; i < events.length; i++) {
      const event = events[i];
      earned += event.units;
      earnedBreaks += event.bonus;
      totals[event.kind]++;
      if (events[i + 1]?.time === event.time) continue;
      // Sum both fractions before truncation. Products are safe integers under
      // the parser's limit of 30,000 notes, including on an all-Break chart.
      const numerator = 100 * earned * bonusDivisor + earnedBreaks * total;
      const fixed = Math.floor((10000 * numerator) / (total * bonusDivisor));
      times.push(event.time);
      values.push(fixed / 10000);
      counts.set(totals, times.length * types.length);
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
