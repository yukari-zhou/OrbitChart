// Run with Node.js, Playwright and Microsoft Edge on Windows.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawn } = require("node:child_process");
const { once } = require("node:events");
const { createInterface } = require("node:readline");
const { chromium } = require("playwright");

const app = path.resolve(__dirname, "../outputs/OrbitChart");
const temp = fs.realpathSync(os.tmpdir());
const state = fs.mkdtempSync(path.join(temp, "orbitchart-layout-"));
const service = spawn(path.join(app, "runtime/python.exe"), [
  "-B", "-u", "-c",
  "import sys;sys.path.insert(0,sys.argv[1]);from server import Handler,ThreadingHTTPServer;s=ThreadingHTTPServer(('127.0.0.1',0),Handler);print(s.server_port,flush=True);s.serve_forever()",
  path.join(app, "app"),
], { env: { ...process.env, ORBIT_DATA: state }, windowsHide: true, stdio: ["ignore", "pipe", "inherit"] });

async function run() {
  let browser;
  try {
    const lines = createInterface({ input: service.stdout });
    const [port] = await once(lines, "line");
    lines.close();
    browser = await chromium.launch({ channel: "msedge" });
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    await page.addInitScript(() => {
      const original = CanvasRenderingContext2D.prototype.arc;
      CanvasRenderingContext2D.prototype.arc = function(x, y, radius, ...rest) {
        if (radius === 240 && this.canvas.id === "ring") {
          const matrix = this.getTransform();
          window.judgeRing = { x: matrix.e, y: matrix.f, radius: radius * matrix.a };
        }
        return original.call(this, x, y, radius, ...rest);
      };
    });
    await page.goto("http://127.0.0.1:" + port);
    await page.waitForFunction(() => window.judgeRing && document.querySelector("#noteCounts dd"));
    for (const [width, height, fullscreen] of [
      [375, 812, false], [850, 900, false], [1440, 900, false],
      [2560, 1440, true], [800, 850, true], [375, 812, true],
    ]) {
      await page.setViewportSize({ width, height });
      if (fullscreen !== await page.evaluate(() => Boolean(document.fullscreenElement)))
        await page.locator("#expand").click();
      await page.waitForFunction((full) => {
        const canvas = document.getElementById("ring");
        const rect = canvas.getBoundingClientRect();
        const stage = document.getElementById("stage").getBoundingClientRect();
        const stats = document.querySelector(".stageScore").getBoundingClientRect();
        const sx = rect.width / canvas.width, sy = rect.height / canvas.height;
        const cx = rect.left + judgeRing.x * sx, cy = rect.top + judgeRing.y * sy;
        const dx = Math.max(0, stats.left - cx, cx - stats.right);
        const dy = Math.max(0, stats.top - cy, cy - stats.bottom);
        return Math.abs(cx - stage.left - stage.width / 2) < 1 &&
          Math.abs(cy - stage.top - stage.height / 2) < 1 &&
          Math.hypot(dx, dy) >= judgeRing.radius * sx &&
          (!full || (Math.abs(cx - innerWidth / 2) < 1 && Math.abs(cy - innerHeight / 2) < 1));
      }, fullscreen, { timeout: 4000 });
    }
    const formats = await page.evaluate(() => ReplayExport.formats.map(f => [f.width, f.height, f.fps]));
    assert.deepEqual(formats, [[1920,1080,60],[1920,1080,120],[2560,1440,60],[2560,1440,120]]);
    console.log("All six preview and fullscreen layouts are centered, with statistics outside the ring.");
  } finally {
    try {
      await browser?.close();
    } finally {
      if (service.exitCode === null) {
        const closed = once(service, "close");
        service.kill();
        await closed;
      }
      const dir = fs.realpathSync(state);
      if (path.dirname(dir) === temp && path.basename(dir).startsWith("orbitchart-layout-"))
        fs.rmSync(dir, { recursive: true, force: true });
    }
  }
}
run().catch(error => { console.error(error); process.exitCode = 1; });
