"use strict";
const SensorOverlay = (() => {
  // Exterior edges of the A–E collision meshes from MajdataPlay JudgeAreas.fbx,
  // commit 59262ab82dce0e64f6a659342222c97cf3bfdf26. Init.unity applies 100 ×
  // 0.021432761. The preview's 240-unit judgement radius spans 4.8 Unity units.
  const units = 107.163805;
  const borders = {
    A: [
      [1.4305, 0.41045],
      [1.59367, 0.24591],
      [2.46331, 0.3639],
      [2.43342, 0.54023],
      [2.31352, 0.92357],
      [2.12026, 1.29928],
      [2.00472, 1.47861],
      [1.30094, 0.95204],
      [1.30053, 0.7278],
      [1.33621, 0.64124],
      [1.37188, 0.55468],
      [1.40119, 0.48256],
    ],
    B: [
      [0.63384, 0.2671],
      [0.87733, 0.02168],
      [0.94984, 0.02168],
      [1.03892, 0.02168],
      [1.30092, 0.27957],
      [1.2133, 0.49071],
      [1.1155, 0.72522],
      [1.07356, 0.72522],
      [0.75656, 0.72522],
      [0.63384, 0.60033],
      [0.63384, 0.49071],
      [0.63384, 0.37637],
    ],
    C: [
      [0.02997, -0.48031],
      [0.20025, -0.48031],
      [0.48205, -0.19942],
      [0.48205, 0.20026],
      [0.20025, 0.47953],
      [0.02997, 0.47953],
    ],
    D: [
      [1.63572, -0.19756],
      [2.06722, -0.26355],
      [2.47541, -0.31566],
      [2.49191, 0.00025],
      [2.47188, 0.32088],
      [2.06722, 0.26214],
      [1.63515, 0.19934],
      [1.82997, 0.00012],
    ],
    E: [
      [1.0989, 0],
      [1.43373, -0.33483],
      [1.76856, 0],
      [1.43373, 0.33483],
    ],
  };
  const rings = { A: 206, B: 109, D: 219, E: 154 };
  const overlays = new Map();

  function build(labels) {
    const image = document.createElement("canvas");
    image.width = image.height = 1080;
    const g = image.getContext("2d");
    g.translate(540, 540);
    g.scale(2, 2);
    g.beginPath();
    g.arc(0, 0, 238.5, 0, 2 * Math.PI);
    g.clip();
    g.strokeStyle = "rgba(145,175,190,0.42)";
    g.lineWidth = 1.25;
    g.lineJoin = "round";
    g.textAlign = "center";
    g.textBaseline = "middle";
    g.font = '600 12px "Segoe UI", sans-serif';
    for (const [family, outline] of Object.entries(borders)) {
      const central = family === "C";
      const count = central ? 2 : 8;
      for (let i = 0; i < count; i++) {
        const angle = central ? i * Math.PI : -Math.PI / 2 + (i * Math.PI) / 4;
        const cs = Math.cos(angle) * units,
          sn = Math.sin(angle) * units;
        g.beginPath();
        for (let j = 0; j < outline.length; j++) {
          const [x, y] = outline[j];
          const px = x * cs - y * sn,
            py = x * sn + y * cs;
          if (j === 0) g.moveTo(px, py);
          else g.lineTo(px, py);
        }
        g.closePath();
        g.fillStyle = "rgba(108,149,166,0.048)";
        g.fill();
        g.stroke();
        if (!labels) continue;
        // Touch notes and the score readout occupy these centers in play.
        // Leave the very middle clear and keep all labels upright.
        const labelAngle =
          angle + (family === "A" || family === "B" ? Math.PI / 8 : 0);
        const x = central
          ? i === 0
            ? 28
            : -28
          : rings[family] * Math.cos(labelAngle);
        const y = central ? 21 : rings[family] * Math.sin(labelAngle);
        g.fillStyle = "rgba(169,193,202,0.65)";
        g.fillText(family + (i + 1), x, y);
      }
    }
    return image;
  }

  function draw(context, labels = false) {
    if (!overlays.has(labels)) overlays.set(labels, build(labels));
    context.drawImage(overlays.get(labels), -270, -270, 540, 540);
  }
  return { draw };
})();
