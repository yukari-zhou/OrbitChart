"use strict";
const ClassicMotion = (() => {
  const birthRadius = 61.25;
  const judgeRadius = 240;
  const travel = judgeRadius - birthRadius;
  const sonicSlot = 10.25;
  const sonicEquivalent = 60;
  const presets = [];

  // Arcade quarter-step menu, including its separate SONIC slot:
  // https://info-maimai.sega.jp/4170/
  // Ring travel/appearance and Touch visibility curves (seconds):
  // https://cjfh.uk/rhythm-game-speed/script.js
  for (let slot = 1; slot <= sonicSlot; slot += 0.25) {
    const speed = slot === sonicSlot ? sonicEquivalent : slot;
    const travelTime = 7.15 / (3 * (speed + 1));
    const touchTime =
      speed < 4.45 ? 40.8 / (7 * speed + 17) : 2.8 / (speed - 1.2);
    presets.push({ travelTime, velocity: travel / travelTime, touchTime });
  }

  function preset(speed) {
    const index = Math.round((speed - 1) * 4);
    return (
      presets[Math.max(0, Math.min(presets.length - 1, index))] || presets[20]
    );
  }

  // deltaSeconds is chart time remaining. A held head stays on the judge line.
  function outer(speed, hs = 1, deltaSeconds) {
    const remainingDistance =
      Math.max(0, deltaSeconds) * preset(speed).velocity * hs;
    return {
      r: Math.max(birthRadius, judgeRadius - remainingDistance),
      scale: Math.max(0, Math.min(1, 2 - remainingDistance / travel)),
    };
  }

  function outerLead(speed, hs = 1) {
    return (2 * preset(speed).travelTime) / hs;
  }

  function touchLead(speed, hs = 1) {
    return preset(speed).touchTime / hs;
  }

  return { outer, outerLead, touchLead };
})();
