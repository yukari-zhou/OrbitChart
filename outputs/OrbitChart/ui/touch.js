const ClassicTouch = (() => {
  const turn = 2 * Math.PI;
  const clamp = (v) => Math.max(0, Math.min(1, v));
  const blue = ["#b9e0e6", "#0cddec", "#109fe5", "#2165d3", "#68e9f1"];
  const gold = ["#ece4b4", "#f1e950", "#f6da0a", "#e19e08", "#f1e693"];
  const orange = ["#ebddaa", "#f7c952", "#f28f1b", "#e04921", "#eee183"];
  // Clockwise from the top-right quadrant, as seen from the player.
  const panels = [
    ["#ffba52", "#fa5713", "#c43712"],
    ["#fff883", "#ffe712", "#e5ad00"],
    ["#65e795", "#18b77f", "#087e64"],
    ["#42e5ff", "#079df1", "#1258c4"],
  ];
  const fireColors = [
    "#ffff40",
    "#ff5b16",
    "#ff3bae",
    "#149dff",
    "#fff022",
    "#baff3a",
  ];

  function disk(c, x, y, radius, color) {
    c.beginPath();
    c.arc(x, y, radius, 0, turn);
    c.fillStyle = color;
    c.fill();
  }

  function polygon(c, radius, sides, angle) {
    c.beginPath();
    for (let i = 0; i < sides; i++) {
      const a = angle + (i * turn) / sides;
      const x = radius * Math.cos(a),
        y = radius * Math.sin(a);
      if (i === 0) c.moveTo(x, y);
      else c.lineTo(x, y);
    }
    c.closePath();
  }

  function outline(c, color, width) {
    c.strokeStyle = color;
    c.lineWidth = width;
    c.stroke();
  }

  function petal(c, width, base, tip) {
    const corner = width * 0.25;
    const rise = (tip - base) * 0.21;
    c.moveTo(-width + corner, base);
    c.lineTo(width - corner, base);
    c.quadraticCurveTo(width + 0.6, base, width - corner * 0.42, base + rise);
    c.lineTo(corner * 0.76, tip - rise * 0.65);
    c.quadraticCurveTo(0, tip + rise * 0.28, -corner * 0.76, tip - rise * 0.65);
    c.lineTo(-width + corner * 0.42, base + rise);
    c.quadraticCurveTo(-width - 0.6, base, -width + corner, base);
    c.closePath();
  }

  function fan(c, gap, colors) {
    c.save();
    c.translate(0, -gap);
    const stripe = c.createLinearGradient(0, -21, 0, 1);
    stripe.addColorStop(0, colors[0]);
    stripe.addColorStop(0.16, colors[1]);
    stripe.addColorStop(0.46, colors[2]);
    stripe.addColorStop(0.68, colors[3]);
    stripe.addColorStop(1, colors[4]);
    c.beginPath();
    petal(c, 20, -20.4, 0);
    outline(c, "#082436", 4.8);
    outline(c, colors[0], 2.05);
    c.beginPath();
    petal(c, 20, -20.4, 0);
    petal(c, 10.8, -15.1, -4.6);
    c.fillStyle = stripe;
    c.fill("evenodd");
    c.beginPath();
    petal(c, 10.8, -15.1, -4.6);
    outline(c, colors[0], 1.05);
    disk(c, 0, -2.5, 2.1, colors[4]);
    c.restore();
  }

  function holdPanel(c, shift, colors) {
    c.save();
    c.translate(shift, -shift);
    c.beginPath();
    c.moveTo(1, -1);
    c.lineTo(1, -30.3);
    c.quadraticCurveTo(2, -31.1, 3.7, -29.6);
    c.lineTo(29.6, -3.7);
    c.quadraticCurveTo(31.1, -2, 30.3, -1);
    c.closePath();
    outline(c, "#172c32", 3.8);
    outline(c, "#c4d4bd", 1.75);
    const surface = c.createLinearGradient(0, 0, 17, -19);
    surface.addColorStop(0, colors[2]);
    surface.addColorStop(0.38, colors[1]);
    surface.addColorStop(0.8, colors[1]);
    surface.addColorStop(1, colors[0]);
    c.fillStyle = surface;
    c.fill();
    c.restore();
  }

  function holdGauge(c, fraction, elapsed) {
    // Each quarter has equal length. Tracing the four edges keeps the
    // completion boundary locked to the corresponding colored panel.
    const r = 39;
    const points = [
      [0, -r],
      [r, 0],
      [0, r],
      [-r, 0],
      [0, -r],
    ];
    c.save();
    c.lineJoin = "round";
    c.beginPath();
    c.arc(0, 0, 36 + 6 * ((elapsed * 3) % 1), 0, turn);
    outline(
      c,
      "rgba(255,240,98," + 0.35 * (1 - ((elapsed * 3) % 1)) + ")",
      2.4,
    );
    for (let i = 0; i < 4; i++) {
      const amount = clamp(4 * fraction - i);
      if (amount === 0) break;
      const [x, y] = points[i],
        [nx, ny] = points[i + 1];
      const ex = x + (nx - x) * amount,
        ey = y + (ny - y) * amount;
      c.beginPath();
      c.moveTo(x, y);
      c.lineTo(ex, ey);
      outline(c, "#67431e", 8);
      outline(c, panels[i][0], 6.8);
      outline(c, "#e9d37b", 1.6);
      if (amount < 1) disk(c, ex, ey, 2.1, "#ffffeb");
    }
    c.restore();
  }

  function draw(c, n, t, lead, size) {
    if (t < n.t - lead || t > n.end || lead <= 0) return;
    const p = clamp(1 + (t - n.t) / lead);
    const close =
      (Math.exp(5 * clamp((p - 0.2) / 0.8)) - 1) / (Math.exp(5) - 1);
    const colors = n.br ? orange : n.each ? gold : blue;
    const held = n.kind === "touchhold";
    c.save();
    c.translate(...n.xy);
    c.scale(size, size);
    c.lineJoin = "round";
    if (held && t >= n.t) {
      const elapsed = t - n.t;
      holdGauge(c, clamp(elapsed / Math.max(0.001, n.end - n.t)), elapsed);
    }
    c.save();
    c.globalAlpha *= clamp(p / 0.2);
    for (let i = 0; i < 4; i++) {
      if (held) holdPanel(c, 12.2 * (1 - close), panels[i]);
      else fan(c, 1.25 + 20.2 * (1 - close), colors);
      c.rotate(Math.PI / 2);
    }
    // Just before impact, the folded fans share a white rim for one frame.
    if (!held && p > 0.965) {
      const s = 21.9;
      c.beginPath();
      c.roundRect(-s, -s, 2 * s, 2 * s, 4.5);
      outline(c, "rgba(255,255,247," + clamp((p - 0.965) / 0.02) + ")", 2.5);
    }
    c.restore();
    disk(c, 0, 0, 5.1, "#0b3542");
    disk(c, 0, 0, 3.95, held ? blue[1] : colors[1]);
    disk(c, -0.65, -0.8, 1.45, held ? blue[4] : colors[4]);
    c.restore();
  }

  function glint(c, r) {
    c.beginPath();
    for (let i = 0; i < 8; i++) {
      const a = (i * Math.PI) / 4,
        length = i % 2 ? r * 0.34 : r;
      const x = Math.cos(a) * length,
        y = Math.sin(a) * length;
      if (i === 0) c.moveTo(x, y);
      else c.lineTo(x, y);
    }
    c.closePath();
    c.fill();
  }

  function tapSparks(c, age) {
    const progress = clamp(age / 0.22);
    const flight = 1 - (1 - progress) ** 2;
    if (age < 0.082) {
      c.save();
      c.globalAlpha *= (1 - age / 0.082) ** 1.2;
      polygon(c, 11 + flight * 24, 6, -Math.PI / 2);
      c.fillStyle = "#ffdf0b";
      c.fill();
      outline(c, "#fff89b", 2);
      c.restore();
    }
    c.save();
    c.globalAlpha *= clamp((1 - progress) / 0.35);
    for (let i = 0; i < 8; i++) {
      const angle = (i * Math.PI) / 4 - 0.37;
      const r = 18 + 12 * flight;
      c.save();
      c.translate(r * Math.cos(angle), r * Math.sin(angle));
      c.rotate(angle + flight * 0.32);
      if (i % 2) {
        polygon(c, 4.1 - progress, 4, Math.PI / 4);
        outline(c, "#e6c543", 1.35);
      } else {
        c.fillStyle = "#ffc72a";
        glint(c, 6.3 - 1.9 * progress);
        c.fillStyle = "#fff57a";
        glint(c, 2.75 - progress);
      }
      c.restore();
      disk(
        c,
        Math.cos(angle + 0.5) * (8 + flight * 9),
        Math.sin(angle + 0.5) * (8 + flight * 9),
        1.45 - 0.65 * progress,
        "#fff793",
      );
    }
    c.restore();
  }

  function holdRelease(c, age) {
    const p = clamp(age / 0.32);
    const flight = 1 - (1 - p) ** 2;
    c.save();
    c.globalAlpha *= clamp((1 - p) / 0.42);
    for (let i = 0; i < 4; i++) {
      c.save();
      c.rotate((i * Math.PI) / 2 + 0.18);
      c.translate(0, -14 - 15 * flight);
      polygon(c, 6 + flight * 15, 6, Math.PI / 3 - 0.18);
      outline(c, "#bc9528", 4 - p);
      outline(c, "#ffed57", 2.45 - 0.8 * p);
      c.restore();
    }
    c.restore();
  }

  function firework(c, age) {
    const p = clamp(age / 0.92);
    const rise = 1 - (1 - p) ** 2;
    c.save();
    if (age < 0.14) {
      const flash = clamp(age / 0.14);
      c.save();
      c.globalAlpha *= 1 - flash;
      const sphere = c.createRadialGradient(0, -9, 1, 0, 0, 42 + flash * 54);
      sphere.addColorStop(0, "#fff683");
      sphere.addColorStop(0.28, "#15faff");
      sphere.addColorStop(0.49, "#b325ff");
      sphere.addColorStop(0.75, "#ff2679");
      sphere.addColorStop(0.88, "#ffdf15");
      sphere.addColorStop(1, "#ffb91000");
      disk(c, 0, 0, 42 + flash * 54, sphere);
      c.restore();
    }
    c.globalAlpha *= Math.min(1, 0.24 + age * 8) * clamp((1 - p) / 0.46);
    const r = 28 + 214 * rise;
    for (let i = 0; i < 32; i++) {
      const a = (i * turn) / 32 + 0.06 * p;
      const end = r * (0.88 + 0.12 * Math.cos(3 * i));
      const color = fireColors[(i * 5 + Math.floor(i / 4)) % fireColors.length];
      const flare = c.createRadialGradient(0, 0, 0, 0, 0, end);
      flare.addColorStop(0, color + "ce");
      flare.addColorStop(0.52, color + "7a");
      flare.addColorStop(0.86, color + "55");
      flare.addColorStop(1, color + "00");
      c.beginPath();
      c.moveTo(0, 0);
      c.arc(0, 0, end, a - 0.059, a + 0.059);
      c.closePath();
      c.fillStyle = flare;
      c.fill();
      if (i % 3 === 0) {
        c.save();
        c.translate(Math.cos(a) * end * 0.83, Math.sin(a) * end * 0.83);
        c.fillStyle = "#fffac4";
        glint(c, 2 + 4 * (0.5 + 0.5 * Math.cos(19 * p + i)));
        c.restore();
      }
    }
    const core = c.createRadialGradient(0, 0, 0, 0, 0, 8 + 27 * (1 - p));
    core.addColorStop(0, "#ffffef");
    core.addColorStop(0.35, "#ffeb81df");
    core.addColorStop(1, "#ffb22100");
    disk(c, 0, 0, 8 + 27 * (1 - p), core);
    c.restore();
  }

  function duration(n, release = false) {
    if (n.kind === "touchhold" && n.end > n.t && !release) return 0;
    if (n.firework) return 0.92;
    return n.kind === "touchhold" ? 0.32 : 0.22;
  }

  function impact(c, n, xy, age, size, release = false) {
    if (age < 0 || age >= duration(n, release)) return;
    c.save();
    c.beginPath();
    c.arc(0, 0, 242, 0, turn);
    c.clip();
    c.translate(...xy);
    if (n.firework) firework(c, age);
    c.scale(size, size);
    c.lineJoin = "round";
    if (n.kind === "touchhold") {
      if (age < 0.32) holdRelease(c, age);
    } else if (age < 0.22) tapSparks(c, age);
    c.restore();
  }

  return { draw, impact, duration };
})();
