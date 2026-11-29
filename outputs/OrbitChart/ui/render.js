"use strict";
const View = (() => {
  const clamp = (x, a = 0, b = 1) => Math.max(a, Math.min(b, x));
  function canvasContext(canvas, fixedSize) {
    const w = fixedSize ? fixedSize.width : canvas.clientWidth,
      h = fixedSize ? fixedSize.height : canvas.clientHeight,
      d = fixedSize ? fixedSize.pixelRatio || 1 : window.devicePixelRatio || 1;
    if (
      canvas.width !== Math.round(w * d) ||
      canvas.height !== Math.round(h * d)
    ) {
      canvas.width = Math.round(w * d);
      canvas.height = Math.round(h * d);
    }
    const c = canvas.getContext("2d");
    c.setTransform(d, 0, 0, d, 0, 0);
    c.clearRect(0, 0, w, h);
    return { c, w, h };
  }
  function circle(c, x, y, r, color, width, fill = false) {
    c.beginPath();
    c.arc(x, y, r, 0, Math.PI * 2);
    if (fill) {
      c.fillStyle = color;
      c.fill();
    } else {
      c.strokeStyle = color;
      c.lineWidth = width;
      c.stroke();
    }
  }
  function point(key, r) {
    const a = ((key * 45 - 112.5) * Math.PI) / 180;
    return [Math.cos(a) * r, Math.sin(a) * r];
  }
  const palettes = {
    tap: ["#ed3888", "#b42167", "#e98db5"],
    each: ["#ecae09", "#c37a0d", "#e9cf77"],
    slide: ["#08f7f5", "#128799", "#a1efef"],
    br: ["#f47718", "#c43c14", "#eeca56"],
  };
  const ink = "#231d32";
  function palette(n) {
    return palettes[
      n.br
        ? "br"
        : n.each
          ? "each"
          : n.kind === "slide" || n.kind.startsWith("touch")
            ? "slide"
            : "tap"
    ];
  }
  function stroke(c, color, width) {
    c.strokeStyle = color;
    c.lineWidth = width;
    c.stroke();
  }
  function starContour(c, r) {
    for (let k = 0; k < 10; k++) {
      const angle = (k / 5 - 0.5) * Math.PI,
        rr = k % 2 ? r * 0.455 : r;
      const x = rr * Math.cos(angle),
        y = rr * Math.sin(angle);
      if (k === 0) c.moveTo(x, y);
      else c.lineTo(x, y);
    }
    c.closePath();
  }
  function band(c, contour, outer, inner, fill) {
    c.beginPath();
    contour(c, outer);
    contour(c, inner);
    c.fillStyle = fill;
    c.fill("evenodd");
  }
  function gloss(c, r, colors) {
    const g = c.createLinearGradient(-r, -r, r * 0.65, r);
    for (const [p, v] of [
      [0, colors[2]],
      [0.19, colors[0]],
      [0.45, colors[1]],
      [0.52, colors[2]],
      [0.7, colors[0]],
      [1, colors[1]],
    ])
      g.addColorStop(p, v);
    return g;
  }
  function reflection(c, x, y, centerX = 0) {
    const g = c.createLinearGradient(centerX - x, -y, centerX + x, y);
    g.addColorStop(0, "#fff5ed5c");
    g.addColorStop(0.28, "#fff5ed31");
    g.addColorStop(0.52, "#fff5ed00");
    g.addColorStop(0.84, "#fff5ed00");
    g.addColorStop(1, "#fff5ed23");
    return g;
  }
  function star(c, x, y, r, colors, rotation, double = false) {
    c.save();
    c.translate(x, y);
    c.rotate(rotation);
    function draw() {
      // Nested filled silhouettes preserve the five acute tips even at high DPI.
      band(c, starContour, r * 1.14, r * 0.4, "#21142b");
      band(c, starContour, r * 1.085, r * 0.45, "#dfcdd9");
      band(c, starContour, r * 1.0, r * 0.55, gloss(c, r, colors));
      band(
        c,
        starContour,
        r * 0.58,
        r * 0.5,
        colors === palettes.tap ? "#7fcfd4" : colors[2],
      );
    }
    if (double) {
      c.save();
      c.rotate(Math.PI / 5);
      draw();
      c.restore();
    }
    draw();
    c.restore();
  }

  function sample(pts, p) {
    const a = clamp(p) * (pts.length - 1),
      i = Math.min(pts.length - 2, Math.floor(a)),
      f = a - i;
    const x = pts[i],
      y = pts[i + 1];
    return [
      x[0] + (y[0] - x[0]) * f,
      x[1] + (y[1] - x[1]) * f,
      Math.atan2(y[1] - x[1], y[0] - x[0]),
    ];
  }
  function chevron(c, x, y, a, size, colors) {
    c.save();
    c.translate(x, y);
    c.rotate(a);
    c.scale(size, size);
    // Defined by filled vertices, the nose and the inset V meet at sharp corners.
    for (const [s, paint] of [
      [1, "#191324"],
      [0.976, colors[1]],
      [0.936, colors[0]],
    ]) {
      c.save();
      c.scale(s, s);
      c.beginPath();
      c.moveTo(-12, -18.5);
      c.lineTo(-1, -18.5);
      c.lineTo(10, 0);
      c.lineTo(-1, 18.5);
      c.lineTo(-12, 18.5);
      c.lineTo(-1, 0);
      c.closePath();
      c.fillStyle = paint;
      c.fill();
      c.restore();
    }
    c.restore();
  }

  function slide(c, n, chart, t, lead, size) {
    if (t < n.t - lead * 0.7 || t >= n.end) return;
    const colors = palette(n);
    c.save();
    c.globalAlpha = clamp((t - n.t + lead * 0.7) / (0.32 * lead));
    let start = n.shoot;
    for (let j = 0; j < n.shapes.length; j++) {
      const shape = n.shapes[j],
        end = start + n.lengths[j],
        p = clamp((t - start) / n.lengths[j]);
      const branches = chart.paths[shape] || [];
      if (t < end && branches.length) {
        if (branches.length === 3) {
          for (let i = 1; i <= 11; i++) {
            const at = i / 12;
            if (at < p) continue;
            const a = sample(branches[0], at),
              b = sample(branches[1], at + 0.025),
              d = sample(branches[2], at);
            c.beginPath();
            c.moveTo(a[0], a[1]);
            c.lineTo(b[0], b[1]);
            c.lineTo(d[0], d[1]);
            c.lineJoin = "round";
            c.lineCap = "round";
            stroke(c, ink, 12 * size);
            stroke(c, colors[0], 8 * size);
          }
        } else {
          const path = branches[0],
            count = chart.arrowCounts[shape];
          for (let i = 1; i < count; i++) {
            const at = i / count;
            if (at < p) continue;
            const [x, y, a] = sample(path, at);
            chevron(c, x, y, a, size, colors);
          }
        }
        if (t >= start || (j === 0 && t >= n.t && !n.hide)) {
          for (const branch of branches) {
            const [x, y, angle] = sample(branch, p);
            if (t >= start && p > 0) {
              const tail = Math.min(p, 0.055 / n.lengths[j]);
              const [backX, backY] = sample(branch, p - tail);
              const afterglow = c.createLinearGradient(backX, backY, x, y);
              afterglow.addColorStop(0, colors[0] + "00");
              afterglow.addColorStop(1, colors[2] + "b3");
              c.save();
              c.lineWidth = 3.5 * size;
              c.lineCap = "round";
              c.strokeStyle = afterglow;
              c.beginPath();
              for (let i = 0; i < 6; i++) {
                const [tx, ty] = sample(branch, p - tail * (1 - i / 5));
                if (i === 0) c.moveTo(tx, ty);
                else c.lineTo(tx, ty);
              }
              c.stroke();
              c.restore();
            }
            const armed = clamp((t - n.t) / Math.max(0.001, n.shoot - n.t));
            const starColors = n.br
              ? palettes.br
              : n.each
                ? palettes.each
                : palettes.tap;
            star(
              c,
              x,
              y,
              (24 + 10 * armed) * size,
              starColors,
              angle + Math.PI / 2,
            );
          }
        }
      }
      start = end;
    }
    c.restore();
  }
  function approach(n, t, flow) {
    return ClassicMotion.outer(flow, n.hs, n.t - t);
  }
  function guide(c, key, r, scale, color) {
    if (scale < 0.08) return;
    const a = ((key * 45 - 112.5) * Math.PI) / 180,
      spread = 0.57;
    c.save();
    c.rotate(a);
    const g = c.createLinearGradient(
      0,
      -r * Math.sin(spread),
      0,
      r * Math.sin(spread),
    );
    g.addColorStop(0, color + "00");
    g.addColorStop(0.3, color + "65");
    g.addColorStop(0.5, color + "c0");
    g.addColorStop(0.7, color + "65");
    g.addColorStop(1, color + "00");
    c.globalAlpha = scale * 0.64;
    c.beginPath();
    c.arc(0, 0, r, -spread, spread);
    stroke(c, g, 1.4);
    c.restore();
  }
  function head(c, n, x, y, s, colors, t) {
    if (s < 0.015) return;
    c.save();
    c.translate(x, y);
    c.scale(s, s);
    if (n.ex) {
      c.shadowBlur = 4;
      c.shadowColor = colors[0] + "ac";
    }
    if (n.kind === "star") {
      star(c, 0, 0, 24, colors, (t - n.t) * (n.spin || 4), n.doubleStar);
    } else {
      const contour = (g, r) => {
        g.moveTo(r, 0);
        g.arc(0, 0, r, 0, 2 * Math.PI);
        g.closePath();
      };
      // A 100% Tap's light rim spans 51.6 units on the 480-unit judge circle.
      band(c, contour, 26.25, 14.8, "#352537");
      c.shadowBlur = 0;
      band(c, contour, 25.8, 15.3, "#dfcad9");
      band(c, contour, 24.1, 16.8, gloss(c, 24, colors));
      band(c, contour, 24.1, 16.8, "#fff3f20d");
      band(c, contour, 22.8, 19.4, reflection(c, 14, 16));
      for (let i = 0; i < 4; i++) {
        const a = ((n.key * 45 + i * 90 - 22.5) * Math.PI) / 180;
        c.beginPath();
        c.arc(0, 0, 21.2, a - 0.025, a + 0.025);
        stroke(c, "#e5c2d0", 5.4);
      }
      if (n.br) {
        c.beginPath();
        c.arc(0, 0, 21.2, -Math.PI * 0.5, Math.PI * 0.5);
        stroke(c, "#f34810", 5.8);
      }
      c.rotate(((n.key * 45 - 112.5) * Math.PI) / 180);
      c.scale(1.35, 0.76);
      const glint = c.createRadialGradient(0, 0, 0, 0, 0, 8.2);
      glint.addColorStop(0, colors[2]);
      glint.addColorStop(0.32, colors[0] + "b0");
      glint.addColorStop(1, colors[0] + "00");
      circle(c, 0, 0, 8.2, glint, 0, true);
    }
    c.restore();
  }
  function hold(c, n, t, flow, size, colors) {
    const h = approach(n, t, flow),
      tail = ClassicMotion.outer(flow, n.hs, n.end - t);
    const s = h.scale * size;
    if (s < 0.01) return;
    const length = h.r - tail.r;
    // The outer three vertices at either end are half of a regular hexagon.
    // Head and tail translate independently. Only the two connecting edges grow.
    function contour(g, r) {
      const side = r * 0.5,
        apothem = (r * Math.sqrt(3)) / 2;
      g.moveTo(-r, 0);
      g.lineTo(-side, -apothem);
      g.lineTo(length + side, -apothem);
      g.lineTo(length + r, 0);
      g.lineTo(length + side, apothem);
      g.lineTo(-side, apothem);
      g.closePath();
    }
    c.save();
    const angle = ((n.key * 45 - 112.5) * Math.PI) / 180;
    c.rotate(angle);
    c.translate(tail.r, 0);
    const active = t >= n.t;
    if (n.ex || active) {
      c.shadowColor = colors[0];
      c.shadowBlur = active ? 4.5 : 3.5;
    }
    const radius = 29.7 * s;
    band(c, contour, radius, radius * 0.58, "#241624");
    c.shadowBlur = 0;
    band(c, contour, radius * 0.988, radius * 0.62, "#ddcbd9");
    band(c, contour, radius * 0.88, radius * 0.685, gloss(c, radius, colors));
    band(c, contour, radius * 0.88, radius * 0.685, "#fff3f20d");
    // Map the screen light across the whole Hold, including both moving caps.
    const half = length / 2;
    const lightAngle = Math.PI / 4 - angle;
    const dx = Math.cos(lightAngle) / (radius + half);
    const dy = Math.sin(lightAngle) / radius;
    const slope = dx * dx + dy * dy;
    band(
      c,
      contour,
      radius * 0.837,
      radius * 0.752,
      reflection(c, dx / slope, dy / slope, half),
    );
    if (active) {
      c.beginPath();
      contour(c, radius * 0.64);
      c.fillStyle = colors[0] + "35";
      c.fill();
    }
    {
      const cx = length;
      c.save();
      c.translate(cx, 0);
      const shine = c.createRadialGradient(0, 0, 0, 0, 0, 9 * s);
      shine.addColorStop(0, "#e9d9e3");
      shine.addColorStop(0.23, colors[2]);
      shine.addColorStop(1, colors[0] + "00");
      circle(c, 0, 0, 9 * s, shine, 0, true);
      c.restore();
    }
    c.restore();
  }

  function comboReadout(c, combo, t, count) {
    const age = count ? t - combo[count - 1] : 1;
    const pop = 1 + 0.075 * clamp(1 - age / 0.13) ** 2;
    c.save();
    c.scale(pop, pop);
    c.textAlign = "center";
    c.textBaseline = "middle";
    c.fillStyle = "#76818d";
    c.font = "800 10px 'Segoe UI',sans-serif";
    c.fillText("COMBO", 0, -17);
    c.font = "italic 900 35px Arial,sans-serif";
    c.lineJoin = "round";
    c.strokeStyle = "#0a0c1a";
    c.lineWidth = 4;
    c.strokeText(String(count), 0, 5);
    c.fillStyle = age < 0.085 ? "#aba392" : "#939aa6";
    c.fillText(String(count), 0, 5);
    c.restore();
  }

  function diamond(c, x, y, r, paint) {
    c.beginPath();
    c.moveTo(x, y - r);
    c.lineTo(x + 0.3 * r, y - 0.27 * r);
    c.lineTo(x + r * 0.72, y);
    c.lineTo(x + 0.3 * r, y + 0.27 * r);
    c.lineTo(x, y + r);
    c.lineTo(x - 0.3 * r, y + 0.27 * r);
    c.lineTo(x - r * 0.72, y);
    c.lineTo(x - 0.3 * r, y - 0.27 * r);
    c.closePath();
    c.fillStyle = paint;
    c.fill();
  }
  function hitHex(c, r, spin, paint, width) {
    c.beginPath();
    for (let k = 0; k < 6; k++) {
      const a = spin + (k * Math.PI) / 3;
      if (!k) c.moveTo(r * Math.cos(a), r * Math.sin(a));
      else c.lineTo(r * Math.cos(a), r * Math.sin(a));
    }
    c.closePath();
    c.lineJoin = "miter";
    stroke(c, paint, width);
  }
  function grade(c, n, xy, age) {
    const a = Math.atan2(xy[1], xy[0]);
    const radius = Math.hypot(...xy);
    const slideEnd = n.kind === "slide";
    const at = radius > 160 ? radius - 42 : radius;
    c.save();
    c.translate(Math.cos(a) * at, Math.sin(a) * at + (radius <= 160 ? 23 : 0));
    let rot = radius > 160 ? a + Math.PI / 2 : 0;
    if (Math.cos(rot) < 0) rot += Math.PI;
    c.rotate(rot);
    const p = clamp(age / 0.31);
    const size = 1 + 0.16 * clamp(1 - p * 6);
    c.scale(size, size);
    c.globalAlpha = clamp((1 - p) * 3.5);
    c.lineJoin = "round";
    c.textAlign = "center";
    c.textBaseline = "middle";
    if (slideEnd) {
      const dir = n.exitAngle ?? 0;
      const arrow = Math.cos(dir - rot) >= 0 ? 1 : -1;
      c.save();
      c.scale(arrow, 1);
      c.beginPath();
      c.moveTo(-37, -8);
      c.lineTo(25, -8);
      c.lineTo(39, 0);
      c.lineTo(25, 9);
      c.lineTo(-37, 9);
      c.lineTo(-28, 0);
      c.closePath();
      c.fillStyle = "#fbae16";
      c.fill();
      stroke(c, "#893a09", 1.7);
      c.restore();
    }
    c.font = "italic 900 13px Arial,sans-serif";
    c.lineWidth = 4.4;
    c.strokeStyle = "#6e310a";
    c.strokeText("PERFECT", 0, 2);
    c.lineWidth = 2.1;
    c.strokeStyle = "#ffac19";
    c.strokeText("PERFECT", 0, 2);
    c.fillStyle = "#fff9cf";
    c.fillText("PERFECT", 0, 2);
    if (!slideEnd) {
      c.font = "900 7px Arial,sans-serif";
      c.lineWidth = 2.4;
      c.strokeStyle = "#69330a";
      c.strokeText("CRITICAL", 0, -8);
      c.fillStyle = "#ffe47a";
      c.fillText("CRITICAL", 0, -8);
    }
    c.restore();
  }
  function effect(c, n, xy, age, size, release = false) {
    if (n.kind.startsWith("touch")) {
      ClassicTouch.impact(c, n, xy, age, size, release);
      return;
    }
    const duration = n.br ? 0.37 : 0.31;
    if (age < 0 || age >= duration) return;
    const p = age / duration,
      travel = 1 - (1 - p) ** 2,
      strength = clamp(1 - p);
    const colors = palette(n);
    c.save();
    c.translate(...xy);
    c.scale(size, size);
    const halo = c.createRadialGradient(0, 0, 1, 0, 0, 24 + 29 * travel);
    halo.addColorStop(0, "#fffbd6c9");
    halo.addColorStop(0.28, "#ffde6690");
    halo.addColorStop(0.7, colors[0] + "30");
    halo.addColorStop(1, colors[0] + "00");
    c.globalAlpha = strength;
    circle(c, 0, 0, 24 + 29 * travel, halo, 0, true);
    const rotation = ((n.key || 1) * Math.PI) / 4;
    c.globalAlpha = strength ** 0.8;
    hitHex(
      c,
      12 + 25 * travel,
      rotation + 0.4 * travel,
      "#fff685",
      3.7 * strength + 0.45,
    );
    hitHex(
      c,
      8 + 19 * travel,
      rotation - 0.52 - travel * 0.32,
      "#ffb629",
      2.6 * strength + 0.4,
    );
    if (n.br) {
      c.save();
      c.rotate(p * 0.35);
      band(c, starContour, 20 + 24 * travel, 18 + 24 * travel, "#fff9af");
      c.restore();
    }
    if (age < 0.075) {
      c.globalAlpha = 1 - age / 0.075;
      diamond(c, 0, 0, n.br ? 23 : 16, "#fffef2");
    }
    const rays = n.br ? 12 : 7;
    for (let k = 0; k < rays; k++) {
      const a = rotation + (2 * Math.PI * k) / rays;
      const dist = 10 + travel * ((n.br ? 44 : 31) + (k % 3) * 4);
      const radius = (1 - p) * (n.br ? 6.5 : 4.3) + (k % 2) * 1.2;
      c.globalAlpha = strength;
      const paint = k % 2 ? "#fff8c9" : "#ffce3d";
      diamond(c, dist * Math.cos(a), dist * Math.sin(a), radius, paint);
    }
    c.restore();
    if (age < 0.31 && (release || n.kind !== "hold")) grade(c, n, xy, age);
  }

  function eachArc(c, notes, t, flow) {
    if (t >= notes[0].t || notes.length < 2) return;
    const { r, scale } = approach(notes[0], t, flow);
    if (scale <= 0) return;
    const keys = notes.map((n) => n.key),
      gap = keys.map((key, i) => (keys[(i + 1) % keys.length] - key + 8) % 8);
    const omit = gap.indexOf(Math.max(...gap)),
      a = keys[(omit + 1) % keys.length] * 45 - 112.5,
      b = keys[omit] * 45 - 112.5;
    c.save();
    c.globalAlpha = 0.84 * scale;
    c.beginPath();
    c.arc(0, 0, r, (a * Math.PI) / 180, (b * Math.PI) / 180);
    stroke(c, "#ffc319", 2.6);
    c.restore();
  }
  // Short etched marks live in the unused margins, outside the outer notes.
  function sideDecor(c, x, y, height, direction) {
    const unit = Math.min(height / 510, 1.7);
    c.save();
    c.translate(x, y);
    c.scale(direction * unit, unit);
    const fade = c.createLinearGradient(0, -105, 0, 105);
    fade.addColorStop(0, "#8bb4bd00");
    fade.addColorStop(0.5, "#8bb4bd39");
    fade.addColorStop(1, "#8bb4bd00");
    c.beginPath();
    c.moveTo(0, -105);
    c.lineTo(0, -23);
    c.moveTo(0, 23);
    c.lineTo(0, 105);
    for (let i = -1; i <= 1; i++) {
      c.moveTo(-3, i * 7 + 2);
      c.lineTo(3, i * 7 - 2);
    }
    stroke(c, fade, 1.1);
    c.restore();
  }
  function render(
    canvas,
    chart,
    t,
    flow,
    size = 1,
    touchFlow = 0,
    options = {},
  ) {
    const { c, w, h } = canvasContext(canvas, options.viewport);
    if (!w || !h) return;
    const z = Math.min((h - 8) / 550, (w - 12) / 550);
    const margin = (w - 546 * z) / 2;
    if (margin > 16) {
      sideDecor(c, Math.min(0.55 * margin, 70), h / 2, h, 1);
      sideDecor(c, w - Math.min(0.55 * margin, 70), h / 2, h, -1);
    }
    c.translate(w / 2, h / 2);
    c.scale(z, z);
    circle(c, 0, 0, 240, "#c0c3c9", 1.45);
    if (options.sensors) SensorOverlay.draw(c, options.labels);
    const combo = chart.combos || [];
    let lo = 0,
      hi = combo.length;
    while (lo < hi) {
      const m = (lo + hi) >> 1;
      if (combo[m] <= t) lo = m + 1;
      else hi = m;
    }
    comboReadout(c, combo, t, lo);
    const visible = [],
      effects = [],
      each = new Set();
    const outerLead = ClassicMotion.outerLead(flow);
    const touchLead = ClassicMotion.touchLead(touchFlow || flow);
    const latest = t + Math.max(outerLead, touchLead) / chart.minHs;
    // Prefix maxima keep a long Hold or Slide visible after later notes finish.
    let first = 0,
      last = chart.notes.length;
    while (first < last) {
      const mid = (first + last) >>> 1;
      if (chart.endPrefix[mid] < t - 0.92) first = mid + 1;
      else last = mid;
    }
    for (let i = first; i < chart.notes.length; i++) {
      const n = chart.notes[i];
      if (n.t > latest) break;
      if (n.end < t - 0.92) continue;
      const inner = n.kind.startsWith("touch");
      const lead = (inner ? touchLead : outerLead) / n.hs;
      if (n.t > t + lead) continue;
      if (n.kind === "slide") {
        slide(c, n, chart, t, lead, size);
        if (t >= n.end && n.lastPoint) {
          effects.push([n, n.lastPoint, t - n.end, true]);
        }
      } else {
        if (t < n.end) visible.push([n, lead]);
        if (n.eachGroup && !each.has(n.eachGroup)) {
          each.add(n.eachGroup);
          eachArc(c, n.eachGroup, t, flow);
        }
        const xy = inner ? n.xy : point(n.key, 240);
        const hitLength = inner ? ClassicTouch.duration(n) : 0.37;
        if (t >= n.t && t < n.t + hitLength)
          effects.push([n, xy, t - n.t, false]);
        if (n.end > n.t && t >= n.end) effects.push([n, xy, t - n.end, true]);
      }
    }
    for (const [n, xy, age, release] of effects)
      effect(c, n, xy, age, size, release);
    for (const [n] of visible)
      if (!n.kind.startsWith("touch") && t <= n.t) {
        const { r, scale } = approach(n, t, flow);
        guide(c, n.key, r, scale, palette(n)[0]);
      }
    for (const [n, lead] of visible.reverse()) {
      const colors = palette(n);
      if (n.kind === "hold") hold(c, n, t, flow, size, colors);
      else if (n.kind.startsWith("touch"))
        ClassicTouch.draw(c, n, t, lead, size);
      else {
        const { r, scale } = approach(n, t, flow);
        const [x, y] = point(n.key, r);
        head(c, n, x, y, scale * size, colors, t);
      }
    }
  }

  function timeline(canvas, chart, time) {
    const { c, w, h } = canvasContext(canvas);
    if (!w) return;
    const start = chart.start || 0,
      d = Math.max(0.001, chart.duration - start),
      p = clamp((time - start) / d);
    const bins = chart.bins || [],
      max = Math.max(1, ...bins),
      step =
        (w * ((chart.scoreDuration ?? chart.duration) - start)) /
        d /
        Math.max(1, bins.length);
    for (let k = 0; k < bins.length; k++) {
      const hh = 2 + Math.sqrt(bins[k] / max) * (h - 6);
      c.fillStyle = k * step <= w * p ? "#8665e0" : "#cfc3ef";
      c.fillRect(k * step, h - hh, Math.max(1, step - 2), hh);
    }
    c.fillStyle = "#6546c7";
    c.fillRect(Math.min(w - 2, w * p), 0, 2, h);
    c.beginPath();
    c.moveTo(w * p - 4, 0);
    c.lineTo(w * p + 4, 0);
    c.lineTo(w * p, 5);
    c.fill();
  }
  function prepare(chart) {
    let maxEnd = -Infinity;
    chart.endPrefix = Float64Array.from(
      chart.notes,
      (n) => (maxEnd = Math.max(maxEnd, n.end)),
    );
    chart.minHs = chart.notes.reduce((min, n) => Math.min(min, n.hs), 1);
    chart.arrowCounts = {};
    for (const [key, branches] of Object.entries(chart.paths || {})) {
      const pts = branches[0] || [];
      let distance = 0;
      for (let i = 1; i < pts.length; i++)
        distance += Math.hypot(
          pts[i][0] - pts[i - 1][0],
          pts[i][1] - pts[i - 1][1],
        );
      chart.arrowCounts[key] = Math.max(3, Math.round(distance / 24));
    }
    const groups = new Map(),
      launches = new Map();
    for (const n of chart.notes) {
      if (n.kind === "slide") {
        const id = n.t + "|" + n.key;
        const paths = chart.paths[n.shapes.at(-1)];
        if (paths?.length) {
          const path = paths[Math.floor(paths.length / 2)],
            last = path.at(-1),
            prev = path.at(-2);
          n.lastPoint = last;
          n.exitAngle = Math.atan2(last[1] - prev[1], last[0] - prev[0]);
        }
        const list = launches.get(id) || [];
        list.push(n);
        launches.set(id, list);
      } else if (n.each && n.key && !n.kind.startsWith("touch")) {
        const id = n.t + "|" + n.hs,
          list = groups.get(id) || [];
        list.push(n);
        groups.set(id, list);
      }
    }
    for (const list of groups.values()) {
      const keys = [...new Map(list.map((n) => [n.key, n])).values()].sort(
        (a, b) => a.key - b.key,
      );
      if (keys.length > 1) for (const n of list) n.eachGroup = keys;
    }
    for (const n of chart.notes)
      if (n.kind === "star") {
        const slides = launches.get(n.t + "|" + n.key) || [];
        n.doubleStar = slides.length > 1;
        if (slides.length)
          n.spin = clamp(
            4 / Math.max(0.1, slides[0].end - slides[0].shoot),
            1.8,
            12,
          );
      }
    chart.combos = chart.notes.map((n) => n.end).sort((a, b) => a - b);
    chart.bins = Array(160).fill(0);
    for (const n of chart.notes) {
      const i = clamp(
        Math.floor(
          ((n.t - chart.start) /
            Math.max(0.001, chart.duration - chart.start)) *
            160,
        ),
        0,
        159,
      );
      chart.bins[i]++;
    }
    return chart;
  }
  return { render, timeline, prepare, sideDecor };
})();
