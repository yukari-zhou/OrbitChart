"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const motion = vm.runInNewContext(
  fs.readFileSync(path.join(__dirname, "../outputs/OrbitChart/ui/approach.js"), "utf8") + "\nClassicMotion",
);
function near(actual, expected) {
  assert.ok(Math.abs(actual - expected) < 1e-8, `${actual} != ${expected}`);
}

const rows = [];
let lastOuter = Infinity;
let lastTouch = Infinity;
for (let speed = 1; speed <= 10.25; speed += .25) {
  const full = motion.outerLead(speed, 1);
  const touch = motion.touchLead(speed, 1);
  assert.ok(full < lastOuter && touch < lastTouch);
  lastOuter = full;
  lastTouch = touch;
  for (const hs of [.05, .5, 1, 2, 100]) {
    const lead = motion.outerLead(speed, hs);
    near(lead * hs, full);
    near(motion.touchLead(speed, hs) * hs, touch);
    for (const [remaining, radius, scale] of [
      [2,61.25,0], [1,61.25,0], [.75,61.25,.5], [.5,61.25,1],
      [.25,150.625,1], [0,240,1], [-.1,240,1],
    ]) {
      const pose = motion.outer(speed, hs, lead*remaining);
      near(pose.r, radius);
      near(pose.scale, scale);
    }
  }
  rows.push({speed:speed === 10.25 ? "SONIC" : speed.toFixed(2),
    outerApproachMs:Math.round(1000*full), outerTravelMs:Math.round(500*full),
    touchApproachMs:Math.round(1000*touch)});
}
assert.equal(rows.length, 38);
near(motion.outerLead(6), 14.3/21);
near(motion.touchLead(1), 1.7);
console.table(rows.filter(r=>["1.00","4.50","6.00","7.50","10.00","SONIC"].includes(r.speed)));
console.log("All 38 speeds × 5 HS multipliers passed spawn, growth, travel and judgement checks.");
