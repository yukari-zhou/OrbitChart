"use strict";
const Achievement = (() => {
  // Units of 500 base points for a Critical Perfect in maimai DX.
  const weights = {
    tap: 1,
    star: 1,
    touch: 1,
    hold: 2,
    touchhold: 2,
    slide: 3,
  };

  function prepare(chart) {
    let total = 0,
      totalBreaks = 0;
    const events = chart.notes.map((n) => {
      const units = n.br ? 5 : weights[n.kind];
      const bonus = n.br ? 1 : 0;
      total += units;
      totalBreaks += bonus;
      const atEnd =
        n.kind === "hold" || n.kind === "touchhold" || n.kind === "slide";
      return { time: atEnd ? n.end : n.t, units, bonus };
    });
    events.sort((a, b) => a.time - b.time);

    const times = [],
      values = [];
    const bonusDivisor = Math.max(1, totalBreaks);
    let earned = 0,
      earnedBreaks = 0;
    for (let i = 0; i < events.length; i++) {
      const event = events[i];
      earned += event.units;
      earnedBreaks += event.bonus;
      if (events[i + 1]?.time === event.time) continue;
      // Sum both fractions before truncation. Products are safe integers under
      // the parser's limit of 30,000 notes, including on an all-Break chart.
      const numerator = 100 * earned * bonusDivisor + earnedBreaks * total;
      const fixed = Math.floor((10000 * numerator) / (total * bonusDivisor));
      times.push(event.time);
      values.push(fixed / 10000);
    }
    return { times, values };
  }

  function at(score, time) {
    let lo = 0,
      hi = score.times.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (score.times[mid] <= time) lo = mid + 1;
      else hi = mid;
    }
    return lo === 0 ? 0 : score.values[lo - 1];
  }

  return { prepare, at };
})();
