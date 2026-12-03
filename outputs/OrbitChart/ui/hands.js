"use strict";
const HandPlay = (() => {
  const grades = ["CRITICAL PERFECT", "PERFECT", "GREAT", "GOOD", "MISS"];
  function prepare(chart, plan) {
    if (plan.results.length !== chart.notes.length)
      throw Error("双手轨迹与当前谱面不匹配");
    const events = [];
    plan.sounding = [];
    plan.scoreTimes = [];
    chart.notes.forEach((n, i) => {
      const grade = plan.grades[i],
        judged = plan.judged[i];
      const sustain = n.kind === "hold" || n.kind === "touchhold";
      const end = sustain ? Math.max(judged, n.end) : judged;
      plan.scoreTimes.push(end);
      events.push([end, grade, plan.directions[i]]);
      if (grade < 7)
        plan.sounding.push(
          n.kind === "slide" ? { ...n, end } : { ...n, t: judged, end },
        );
    });
    events.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    let combo = 0;
    plan.times = [];
    plan.combos = [];
    plan.misses = [];
    plan.verdicts = [];
    plan.distribution = [0, 0, 0, 0, 0];
    plan.gradeCounts = new Uint32Array((events.length + 1) * grades.length);
    for (const [time, grade, direction] of events) {
      const category = grade === 0 ? 0 : grade <= 2 ? 1 : grade <= 5 ? 2 : grade - 3;
      plan.distribution[category]++;
      plan.gradeCounts.set(plan.distribution, (plan.times.length + 1) * grades.length);
      const timing = direction < 0 ? "FAST " : direction > 0 ? "LATE " : "";
      const name = grades[category];
      plan.verdicts.push(timing + name);
      combo = grade < 7 ? combo + 1 : 0;
      if (grade > 2) plan.misses.push(time);
      plan.times.push(time);
      plan.combos.push(combo);
    }
    return plan;
  }

  function status(plan, time) {
    const count = Achievement.indexAt(plan, time);
    if (count && count === plan.times.length) {
      return plan.misses.length ? "未达 P " + plan.misses.length + " / " + count : "ALL PERFECT · " + count;
    }
    return count ? plan.verdicts[count - 1] : "双手模拟";
  }

  function pose(track, t) {
    let lo = 0,
      hi = track.length;
    while (lo < hi) {
      const m = (lo + hi) >>> 1;
      if (track[m][0] <= t) lo = m + 1;
      else hi = m;
    }
    const a = track[Math.max(0, lo - 1)],
      b = track[lo];
    if (!b || b === a) return a.slice(1);
    const u = (t - a[0]) / (b[0] - a[0]);
    return [a[1] + u * (b[1] - a[1]), a[2] + u * (b[2] - a[2]), a[3]];
  }

  const colors = ["#79e5fb", "#ffae76"];
  function draw(c, plan, t) {
    c.save();
    plan.tracks.forEach((track, i) => {
      const [x, y, mode] = pose(track, t);
      const color = colors[i];
      if (mode < -14) {
        c.beginPath();
        c.arc(x, y, -mode, 0, Math.PI * 2);
        c.fillStyle = color + "16";
        c.strokeStyle = color + "83";
        c.lineWidth = 1;
        c.fill();
        c.stroke();
      }
      c.beginPath();
      c.arc(x, y, mode ? 10 : 7, 0, Math.PI * 2);
      c.lineWidth = 2;
      c.fillStyle = mode ? color : "#152131";
      c.strokeStyle = mode ? "#172431" : color;
      c.fill();
      c.stroke();
      if (mode) {
        c.beginPath();
        c.arc(x, y, 14, 0, Math.PI * 2);
        c.lineWidth = 1.4;
        c.strokeStyle = color;
        c.stroke();
      }
      c.font = "bold 8px Arial";
      c.textAlign = "center";
      c.textBaseline = "middle";
      c.fillStyle = mode ? "#102032" : color;
      c.fillText(i ? "R" : "L", x, y + 0.5);
    });
    c.restore();
  }
  return { prepare, pose, draw, status, grades };
})();
