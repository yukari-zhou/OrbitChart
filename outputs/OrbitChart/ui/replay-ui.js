"use strict";
(() => {
  const dialog = $("replayDialog"),
    form = $("replayForm");
  let session = null,
    job = null,
    downloadUrl = null;

  const quality = $("replayQuality");
  for (const format of ReplayExport.formats) {
    quality.add(
      new Option(
        format.width + " × " + format.height + " · " + format.fps + " 帧/秒",
        format.id,
      ),
    );
  }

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
    const scale = s.format.width / 1280;
    const fixed = { width: 680, height: 680, pixelRatio: scale };
    const sans = '"Microsoft YaHei UI", "Microsoft YaHei", sans-serif';
    let titleLines, designerLines;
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
    function wrap(value, font, width, limit) {
      g.font = font;
      const lines = [""];
      for (const ch of value) {
        const i = lines.length - 1;
        if (g.measureText(lines[i] + ch).width <= width) {
          lines[i] += ch;
        } else if (i < limit - 1) {
          lines.push(ch);
        } else {
          const tail = Array.from(lines[i]);
          while (tail.length && g.measureText(tail.join("") + "…").width > width) tail.pop();
          lines[i] = tail.join("") + "…";
          break;
        }
      }
      return lines;
    }
    return (canvas, t) => {
      if (surface !== canvas) {
        surface = canvas;
        g = canvas.getContext("2d", { alpha: false });
        g.setTransform(scale, 0, 0, scale, 0, 0);
        background = g.createRadialGradient(640, 360, 30, 640, 360, 670);
        background.addColorStop(0, "#151e29");
        background.addColorStop(0.72, "#0e151e");
        background.addColorStop(1, "#090e15");
      }
      g.fillStyle = background;
      g.fillRect(0, 0, 1280, 720);
      View.render(board, s.chart, t, s.flow, s.size, s.touchFlow, {
        viewport: fixed,
        jacket: s.jacket,
        brightness: s.jacketBrightness,
        sensors: s.sensors,
        rotateStars: s.rotateStars,
        labels: s.sensorLabels,
        hands: s.handsPlan,
      });
      // Canvas coordinates are logical 1280 × 720. Both axes stay centered at every preset.
      g.drawImage(
        board,
        (1280 - fixed.width) / 2,
        (720 - fixed.height) / 2,
        fixed.width,
        fixed.height,
      );
      View.sideDecor(g, 321, 360, 580, 1);
      View.sideDecor(g, 959, 360, 580, -1);
      const left = 36,
        right = 995,
        rail = 248;
      const titleFont = "bold 28px " + sans;
      const creditFont = "17px " + sans;
      titleLines ??= wrap(s.title, titleFont, rail, 3);
      designerLines ??= wrap("谱师　" + s.designer, creditFont, rail, 2);
      let y = 248 - 18 * (titleLines.length - 1) - 11 * (designerLines.length - 1);
      for (const line of titleLines) {
        text(line.trim(), left, y, titleFont, "#ebeaf2", rail);
        y += 36;
      }
      if (s.artist) {
        text(s.artist, left, y, creditFont, "#b5b4c4", rail);
        y += 25;
      }
      for (const line of designerLines) {
        text(line, left, y, creditFont, "#b5b4c4", rail);
        y += 23;
      }
      text(s.difficulty, left, y + 12, "bold 17px " + sans, "#c6aee8", rail);
      text(bpmAt(s.chart, t) + " BPM", left, y + 39, "17px Consolas, monospace", "#c7cbd6", rail);
      const fraction = Math.max(
        0,
        Math.min(
          1,
          (t - s.chart.start) / (s.chart.duration - s.chart.start || 1),
        ),
      );
      g.fillStyle = "#36404a";
      g.fillRect(left, 477, rail, 2);
      g.fillStyle = "#ac95d0";
      g.fillRect(left, 477, rail * fraction, 2);
      text(
        fmt(t) + "  /  " + fmt(s.chart.duration),
        left,
        505,
        "16px Consolas, monospace",
        "#b8bfcc",
      );

      const score = s.achievement;
      const row = Achievement.indexAt(score, t);
      text("达成率", right, 208, "18px " + sans, "#b5bdca");
      if (s.handsPlan)
        text(HandPlay.status(s.handsPlan, t),
          right, 176, "15px " + sans, "#a7bbcd");
      text(
        (score.values[row - 1] ?? 0).toFixed(4) + "%",
        right,
        257,
        "bold 45px Consolas, monospace",
        "#f2edf9",
        rail,
      );
      text(s.handsPlan ? "PERFECT / 总数" : "已判定 / 总数", right, 312, "15px " + sans, "#99a5b4");
      Achievement.types.forEach(([, label], i) => {
        const y = 346 + i * 36;
        text(label, right, y, "18px " + sans, "#b1b9c5");
        g.textAlign = "right";
        text(
          score.counts[row * Achievement.types.length + i] +
            "/" +
            score.totals[i],
          right + rail,
          y,
          "18px Consolas, monospace",
          "#d7dce5",
        );
        g.textAlign = "left";
      });
      if (s.handsPlan) {
        const offset = Achievement.indexAt(s.handsPlan, t) * HandPlay.grades.length;
        HandPlay.grades.forEach((name, i) => {
          const y = 536 + i * 22;
          text(name, right, y, "14px " + sans, "#a6afbd", rail - 42);
          g.textAlign = "right";
          text(String(s.handsPlan.gradeCounts[offset + i]), right + rail, y, "15px Consolas, monospace", "#d7dce5");
          g.textAlign = "left";
        });
      }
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
      ? session.format.width +
        " × " +
        session.format.height +
        " · " +
        session.format.fps +
        " 帧/秒 · " +
        session.rate +
        "× · 成片 " +
        fmt((end - start) / session.rate) +
        "。含配乐、已开启的音效、达成率与音符统计。"
      : "起点须早于终点，范围为 " +
        session.chart.start +
        " 至 " +
        session.chart.duration +
        " 秒。";
  }

  function busy(active) {
    quality.disabled = active;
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
    if (jacketPending) await jacketPending;
    if (ticket !== openSeq || dialog.open) return;
    // Flush a pending source edit before taking the export snapshot.
    await parse(time);
    if (ticket !== openSeq || dialog.open) return;
    if (!chart.notes.length) return toast("当前难度没有可录制的音符");
    if (handPending) await handPending;
    if (ticket !== openSeq || (showHands && !handPlan)) return;
    session = {
      chart,
      achievement,
      track,
      flow,
      touchFlow,
      rate,
      size: noteScale,
      jacket: jacketImage,
      jacketBrightness,
      sensors: showSensors,
      rotateStars,
      sensorLabels: showSensorLabels,
      handsPlan: handPlan,
      hits: { ...hitPrefs },
      cursor: Math.max(chart.start, Math.min(time, chart.duration)),
      title: doc.get("title") || "未命名谱面",
      artist: doc.get("artist") || "",
      designer: chartDesigner(),
      difficulty: difficultyLabel(diff),
      ready: false,
    };
    clearDownload();
    $("replayRange").value = "all";
    $("replayStart").value = chart.start;
    $("replayEnd").value = chart.duration;
    $("replayStatus").textContent = "";
    $("replayInfo").textContent = "正在检查本机视频编码器…";
    busy(false);
    describeRange();
    dialog.showModal();
    await selectFormat();
  }

  async function selectFormat() {
    const s = session;
    if (!s || job) return;
    const format = ReplayExport.formats.find((f) => f.id === quality.value);
    s.ready = false;
    s.format = format;
    describeRange();
    $("replayInfo").textContent = "正在检查所选规格的本机编码器…";
    try {
      await ReplayExport.supported(format);
      if (s !== session || s.format !== format) return;
      s.ready = true;
      describeRange();
    } catch (err) {
      if (s === session && s.format === format)
        $("replayInfo").textContent = err.message;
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
  quality.addEventListener("change", selectFormat);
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
