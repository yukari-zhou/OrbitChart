"use strict";
(() => {
  const dialog = $("replayDialog"),
    form = $("replayForm");
  let session = null,
    job = null,
    downloadUrl = null;

  function filename(title, difficulty) {
    const safeTitle = title
      .replace(/[<>:"/\\|?*\u0000-\u001f]/g, " ")
      .trim()
      .slice(0, 96);
    return (
      "Orbit - " +
      (safeTitle || "未命名谱面") +
      " - " +
      difficulty.replace(":", "-") +
      ".mp4"
    );
  }

  function makePainter(s) {
    const board = document.createElement("canvas");
    const fixed = { width: 680, height: 680 };
    const sans = '"Microsoft YaHei UI", "Microsoft YaHei", sans-serif';
    let surface = null,
      g = null,
      background = null;
    function text(value, x, y, font, color, maxWidth) {
      g.font = font;
      g.fillStyle = color;
      if (maxWidth && g.measureText(value).width > maxWidth) {
        const chars = Array.from(value);
        while (
          chars.length &&
          g.measureText(chars.join("") + "…").width > maxWidth
        )
          chars.pop();
        value = chars.join("") + "…";
      }
      g.fillText(value, x, y);
    }
    return (canvas, t) => {
      if (surface !== canvas) {
        surface = canvas;
        g = canvas.getContext("2d", { alpha: false });
        background = g.createRadialGradient(354, 350, 30, 354, 350, 580);
        background.addColorStop(0, "#272c40");
        background.addColorStop(0.72, "#1b202e");
        background.addColorStop(1, "#131722");
      }
      g.fillStyle = background;
      g.fillRect(0, 0, canvas.width, canvas.height);
      View.render(board, s.chart, t, s.flow, s.size, s.touchFlow, {
        viewport: fixed,
        sensors: s.sensors,
        labels: s.sensorLabels,
      });
      g.drawImage(board, 18, 20);
      g.fillStyle = "#383c4a";
      g.fillRect(727, 78, 1, 570);
      const x = 767,
        width = 470;
      text(s.title, x, 154, "bold 36px " + sans, "#f3eff9", width);
      text(s.artist, x, 197, "22px " + sans, "#b9b4c9", width);
      text(s.difficulty, x, 255, "bold 21px " + sans, "#c8b0fa", width);
      text("达成率", x, 353, "23px " + sans, "#c7c2d4");
      text(
        Achievement.at(s.achievement, t).toFixed(4) + "%",
        x,
        431,
        "bold 64px Consolas, monospace",
        "#f4efff",
        width,
      );
      const fraction = Math.max(
        0,
        Math.min(
          1,
          (t - s.chart.start) / (s.chart.duration - s.chart.start || 1),
        ),
      );
      g.fillStyle = "#403e50";
      g.fillRect(x, 568, width, 3);
      g.fillStyle = "#b89ce9";
      g.fillRect(x, 568, width * fraction, 3);
      text(
        fmt(t) + "  /  " + fmt(s.chart.duration),
        x,
        615,
        "23px Consolas, monospace",
        "#cdc8d9",
      );
    };
  }

  function clearDownload() {
    if (downloadUrl) URL.revokeObjectURL(downloadUrl);
    downloadUrl = null;
  }

  function interval() {
    if (!session) return null;
    const mode = $("replayRange").value;
    if (mode === "segment")
      return [$("replayStart").valueAsNumber, $("replayEnd").valueAsNumber];
    return [
      mode === "cursor" ? session.cursor : session.chart.start,
      session.chart.duration,
    ];
  }

  function describeRange() {
    if (!session || job) return;
    $("replayTimes").hidden = $("replayRange").value !== "segment";
    const [start, end] = interval();
    const valid =
      Number.isFinite(start) &&
      Number.isFinite(end) &&
      start >= session.chart.start - 1e-6 &&
      end <= session.chart.duration + 1e-6 &&
      end > start;
    $("replaySubmit").disabled = !session.ready || !valid;
    if (!session.ready) return;
    $("replayInfo").textContent = valid
      ? "1280 × 720 · 30 帧/秒 · " +
        session.rate +
        "× · 成片 " +
        fmt((end - start) / session.rate) +
        "。录入当前配乐、已开启的音效和达成率。"
      : "起点须早于终点，范围为 " +
        session.chart.start +
        " 至 " +
        session.chart.duration +
        " 秒。";
  }

  function busy(active) {
    $("replayRange").disabled = active;
    $("replayStart").disabled = active;
    $("replayEnd").disabled = active;
    $("replaySubmit").disabled = active;
    $("replayCancel").textContent = active ? "取消导出" : "关闭";
    $("replayProgress").hidden = !active;
  }

  async function open() {
    if (dialog.open || job) return;
    pause();
    const ticket = openSeq;
    if (scorePending) await scorePending;
    if (audioPending) await audioPending;
    if (ticket !== openSeq || dialog.open) return;
    // Flush a pending source edit before taking the export snapshot.
    await parse(time);
    if (ticket !== openSeq || dialog.open) return;
    if (!chart.notes.length) return toast("当前难度没有可录制的音符");
    session = {
      chart,
      achievement,
      track,
      flow,
      touchFlow,
      rate,
      size: noteScale,
      sensors: showSensors,
      sensorLabels: showSensorLabels,
      hits: { ...hitPrefs },
      cursor: Math.max(chart.start, Math.min(time, chart.duration)),
      title: doc.get("title") || "未命名谱面",
      artist: doc.get("artist") || "",
      difficulty:
        names[diff] +
        (doc.get("lv_" + diff) ? "  " + doc.get("lv_" + diff) : ""),
      ready: false,
    };
    const s = session;
    clearDownload();
    $("replayRange").value = "all";
    $("replayStart").value = chart.start;
    $("replayEnd").value = chart.duration;
    $("replayStatus").textContent = "";
    $("replayInfo").textContent = "正在检查本机视频编码器…";
    busy(false);
    describeRange();
    dialog.showModal();
    try {
      await ReplayExport.supported();
      if (s !== session) return;
      s.ready = true;
      describeRange();
    } catch (err) {
      if (s === session) $("replayInfo").textContent = err.message;
    }
  }

  async function start(e) {
    e.preventDefault();
    if (!session?.ready || job || $("replaySubmit").disabled) return;
    const s = session,
      controller = new AbortController(),
      [start, end] = interval();
    const name = filename(s.title, s.difficulty);
    job = controller;
    clearDownload();
    busy(true);
    $("replayProgress").value = 0;
    $("replayStatus").textContent = "正在准备视频…";
    let target = null;
    try {
      if (typeof window.showSaveFilePicker === "function") {
        try {
          target = await window.showSaveFilePicker({
            suggestedName: name,
            id: "orbit-replay",
            types: [
              { description: "MP4 视频", accept: { "video/mp4": [".mp4"] } },
            ],
          });
        } catch (err) {
          if (!["SecurityError", "NotAllowedError"].includes(err.name))
            throw err;
        }
      }
      controller.signal.throwIfAborted();
      let last = -1;
      const blob = await ReplayExport.run({
        ...s,
        start,
        end,
        draw: makePainter(s),
        target,
        signal: controller.signal,
        onProgress(value) {
          const pc = Math.min(99, Math.floor(value * 100));
          if (pc === last) return;
          last = pc;
          $("replayProgress").value = value;
          $("replayStatus").textContent = "正在导出 " + pc + "%";
        },
      });
      $("replayProgress").value = 1;
      $("replayStatus").textContent = target
        ? "已保存 " + target.name
        : "回放已导出。";
      if (blob) {
        downloadUrl = URL.createObjectURL(blob);
        const link = document.createElement("a");
        link.href = downloadUrl;
        link.download = name;
        link.textContent = "下载 MP4";
        $("replayStatus").append(" ", link);
        link.click();
      }
    } catch (err) {
      $("replayStatus").textContent =
        err.name === "AbortError" || controller.signal.aborted
          ? "已取消导出。"
          : "导出失败。" + (err.message || String(err));
    } finally {
      job = null;
      busy(false);
      describeRange();
    }
  }

  function cancel() {
    if (job) job.abort();
    else dialog.close();
  }
  $("recordReplay").addEventListener("click", safe(open));
  for (const id of ["replayStart", "replayEnd", "replayRange"])
    $(id).addEventListener(
      id === "replayRange" ? "change" : "input",
      describeRange,
    );
  form.addEventListener("submit", start);
  $("replayCancel").addEventListener("click", cancel);
  dialog.addEventListener("cancel", (e) => {
    if (job) {
      e.preventDefault();
      cancel();
    }
  });
  dialog.addEventListener("close", () => {
    session = null;
    clearDownload();
  });
})();
