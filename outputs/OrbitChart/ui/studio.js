"use strict";
const $ = (id) => document.getElementById(id);
const esc = (s) =>
  String(s ?? "").replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ],
  );
const glyphs = {
  studio:
    '<rect x="3" y="4" width="18" height="16" rx="3"/><path d="M14 4v16M3 15h11"/>',
  library: '<path d="M4 5v14M8 4v15M12 5v14M15 5l4 14"/>',
  folder: '<path d="M3 7V5h7l2 3h8v11H3z"/>',
  help: '<circle cx="12" cy="12" r="9"/><path d="M9.5 9a2.5 2.5 0 1 1 4 2c-1.1.7-1.5 1.1-1.5 2.5M12 16h.01"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  import: '<path d="M12 3v12m-5-5 5 5 5-5M4 15v5h16v-5"/>',
  export: '<path d="M12 16V4m-5 5 5-5 5 5M4 15v5h16v-5"/>',
  expand: '<path d="M4 9V4h5m6 0h5v5M4 15v5h5m6 0h5v-5"/>',
  disc: '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="3"/><path d="M12 6a6 6 0 0 1 6 6"/>',
  sliders:
    '<path d="M3 6h5m4 0h9M3 17h11m4 0h3"/><circle cx="10" cy="6" r="2"/><circle cx="16" cy="17" r="2"/>',
  code: '<path d="m7 7-5 5 5 5m10-10 5 5-5 5m-3-14-4 18"/>',
  pulse: '<path d="M2 13h4l3-8 5 15 3-10 2 3h3"/>',
  wave: '<path d="M3 10v4m4-8v12m5-16v20m5-15v10m4-7v4"/>',
  rewind: '<path d="M5 5v14m13-13-10 6 10 6z"/>',
  play: '<path d="m8 5 11 7-11 7z" fill="currentColor"/>',
  pause: '<path d="M8 5v14m8-14v14" stroke-width="4"/>',
  sound:
    '<path d="M3 10h4l5-4v12l-5-4H3zm12-1a5 5 0 0 1 0 6m3-9a9 9 0 0 1 0 12"/>',
  music:
    '<path d="M9 16V6l10-2v10"/><ellipse cx="6" cy="17" rx="3" ry="2"/><ellipse cx="16" cy="15" rx="3" ry="2"/>',
  close: '<path d="m6 6 12 12M18 6 6 18"/>',
};
const ico = (k) =>
  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
  glyphs[k] +
  "</svg>";
document
  .querySelectorAll("[data-i]")
  .forEach((el) => el.insertAdjacentHTML("afterbegin", ico(el.dataset.i)));
const names = [
  "",
  "EASY",
  "BASIC",
  "ADVANCED",
  "EXPERT",
  "MASTER",
  "Re:MASTER",
  "UTAGE",
];
function fmt(t, decimal = true) {
  const neg = t < -0.0001 ? "-" : "";
  const n = Math.floor((Math.abs(t) + 0.000001) * 100);
  return (
    neg +
    String(Math.floor(n / 6000)).padStart(2, "0") +
    ":" +
    String(Math.floor(n / 100) % 60).padStart(2, "0") +
    (decimal ? "." + String(n % 100).padStart(2, "0") : "")
  );
}
async function api(path, data) {
  const r = await fetch(
    path,
    data === undefined
      ? {}
      : {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(data),
        },
  );
  if (!r.ok) {
    const e = await r.json().catch(() => ({}));
    throw Error(e.error || "本地服务未响应（" + r.status + "）");
  }
  return r.json();
}
let toastTimer;
function toast(m) {
  $("toast").textContent = m;
  $("toast").hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => ($("toast").hidden = true), 4200);
}
function safe(fn) {
  return (...args) =>
    Promise.resolve()
      .then(() => fn(...args))
      .catch((e) => toast(e.message || String(e)));
}
function on(id, event, fn) {
  $(id).addEventListener(event, safe(fn));
}
function modal(title, html) {
  $("dialogTitle").textContent = title;
  $("dialogBody").innerHTML = html;
  if (!$("dialog").open) $("dialog").showModal();
}
$("closeDialog").onclick = () => $("dialog").close();
function splitDoc(text) {
  text = text.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
  const ms = [...text.matchAll(/^&([\w.-]+)=/gm)],
    data = new Map();
  if (!ms.length) {
    if (!/[({]/.test(text))
      throw Error("未找到 Simai 谱面，请选择 maidata.txt 或含谱面的压缩包");
    data.set("title", "导入谱面");
    data.set("inote_5", text.trim());
    return data;
  }
  ms.forEach((m, i) =>
    data.set(
      m[1].toLowerCase(),
      text
        .slice(m.index + m[0].length, ms[i + 1]?.index ?? text.length)
        .trimEnd(),
    ),
  );
  if (![...data].some(([k, v]) => /^inote_[1-7]$/.test(k) && v.trim()))
    throw Error("文件中没有可用的 inote 难度段");
  return data;
}
function encodeDoc(d) {
  return [...d].map(([k, v]) => "&" + k + "=" + v).join("\n") + "\n";
}
function options(el, values) {
  el.replaceChildren(...values.map(([v, l]) => new Option(l, v)));
}
options(
  $("lane"),
  Array.from({ length: 8 }, (_, i) => [i + 1, i + 1]),
);
function flowLabel(value) {
  return value === 10.25 ? "SONIC" : value.toFixed(2);
}
function showFlow() {
  $("flow").value = flow;
  $("flowValue").textContent = flowLabel(flow);
  $("flow").setAttribute("aria-valuetext", flowLabel(flow));
}
options($("touchFlow"), [
  [0, "跟随外圈"],
  ...Array.from({ length: 38 }, (_, i) => {
    const value = 1 + i / 4;
    return [value, flowLabel(value)];
  }),
]);
options(
  $("noteSize"),
  [70, 80, 90, 95, 100, 105, 110, 120, 130, 140].map((v) => [v, v + "%"]),
);
$("noteSize").value = "100";
options(
  $("rate"),
  [0.25, 0.5, 0.65, 0.75, 0.85, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2].map((x) => [
    x,
    x + "×",
  ]),
);
$("rate").value = "1";
let doc = new Map(),
  diff = 5,
  projectID = "",
  label = "",
  revision = 0,
  dirty = false,
  saveTimer,
  parseTimer,
  saveQueue = Promise.resolve(),
  loadSeq = 0,
  checkSeq = 0;
let chart = View.prepare({
    notes: [],
    paths: {},
    start: 0,
    duration: 1,
    syntax: [],
    bpm: [],
  }),
  time = 0,
  playing = false,
  hitPrefs = { ...HitAudio.defaults },
  flow = 6,
  touchFlow = 0,
  showSensors = false,
  rotateStars = true,
  showSensorLabels = false,
  showHands = false,
  handPlan = null,
  handPending = null,
  handTicket = 0,
  jacketBrightness = 30,
  noteScale = 1,
  rate = 1,
  ctx,
  track,
  trackLabel = "",
  trackNode,
  clockStart = 0,
  baseTime = 0,
  sfxCursor = 0,
  audioSeq = 0,
  audioPending = null,
  audioRef = null,
  jacketSeq = 0,
  jacketPending = null,
  jacketImage = null,
  jacketRef = null,
  libraryID = null,
  openSeq = 0,
  scorePending = null,
  cues = [],
  refresh = true,
  report = null;
let achievement = Achievement.prepare(chart);
let shownScore = null,
  shownRow = -1;
const classicCountsTitle = $("noteCounts").title;
function applyHands(plan) {
  handPlan = plan;
  achievement = Achievement.prepare(chart, plan);
  cues = HitAudio.events(plan?.sounding ?? chart.notes);
  const badge = $("autoMode");
  $("handGrades").hidden = !plan;
  badge.textContent = plan ? "双手模拟 · 全谱未达 P " + plan.misses.length : "AUTO PLAY";
  badge.title = plan ? HandPlay.grades
    .map((name, i) => name + "  " + plan.distribution[i]).join("\n") : "";
  $("noteCounts").title = plan ? "模拟 PERFECT 数 / 全谱总数" : classicCountsTitle;
  $("noteCounts").setAttribute("aria-label", plan ? "各类音符模拟 PERFECT 数与总数" : "各类音符已判定数与总数");
  if (playing) rebase(currentTime());
  refresh = true;
}
function loadHandPlan() {
  const ticket = ++handTicket;
  if (loadHandPlan.job) api("/api/hand-cancel", { job: loadHandPlan.job }).catch(() => {});
  loadHandPlan.job = null;
  applyHands(null);
  handPending = null;
  if (!showHands || !chart.notes.length) return;
  const source = chart;
  $("autoMode").textContent = "正在规划双手…";
  const token = crypto.randomUUID();
  loadHandPlan.job = token;
  const progress = setInterval(async () => {
    if (ticket !== handTicket) return;
    try {
      const status = await api("/api/hand-progress/" + token);
      if (ticket === handTicket && loadHandPlan.job === token && status.message)
        $("autoMode").textContent = status.message;
    } catch {}
  }, 1200);
  const job = api("/api/hands", { ...payload(), rate, job: token }).then(data => {
    if (ticket === handTicket && source === chart) applyHands(HandPlay.prepare(source, data));
  }).catch(error => {
    if (ticket === handTicket) {
      $("autoMode").textContent = "双手规划失败";
      toast(error.message || "双手规划失败");
    }
  }).finally(() => {
    clearInterval(progress);
    if (ticket === handTicket) { handPending = null; loadHandPlan.job = null; }
  });
  handPending = job;
  return job;
}
const counterValues = Achievement.types.map(([, label]) => {
  const item = document.createElement("div");
  const name = document.createElement("dt");
  const value = document.createElement("dd");
  name.textContent = label;
  item.append(name, value);
  $("noteCounts").append(item);
  return value;
});
const gradeValues = HandPlay.grades.map((grade, i) => {
  const box = document.createElement("div");
  const label = document.createElement("dt");
  const value = document.createElement("dd");
  label.textContent = i === 0 ? "CRITICAL" : grade;
  box.title = grade;
  box.append(label, value);
  $("handGrades").append(box);
  return value;
});
function updateScore(time) {
  if (handPlan?.times.length) {
    const label = HandPlay.status(handPlan, time);
    if ($("autoMode").textContent !== label) $("autoMode").textContent = label;
  }
  const row = Achievement.indexAt(achievement, time);
  if (shownScore === achievement && row === shownRow) return;
  shownScore = achievement;
  shownRow = row;
  $("achievementValue").textContent =
    (achievement.values[row - 1] ?? 0).toFixed(4) + "%";
  counterValues.forEach((value, i) => {
    const current = achievement.counts[row * counterValues.length + i];
    value.textContent = current + "/" + achievement.totals[i];
  });
  if (handPlan) {
    const base = Achievement.indexAt(handPlan, time) * gradeValues.length;
    gradeValues.forEach((value, i) => { value.textContent = handPlan.gradeCounts[base + i]; });
  }
}
const payload = () => ({
  body: doc.get("inote_" + diff) || "",
  first: Number(doc.get("first_" + diff) || doc.get("first") || 0),
  bpm: Number(doc.get("wholebpm")) || 0,
});
function saveData() {
  return {
    id: projectID,
    title: doc.get("title") || "未命名谱面",
    text: encodeDoc(doc),
    diff,
    audioRef,
    jacketRef,
    libraryID,
  };
}
async function flushSave() {
  clearTimeout(saveTimer);
  if (!dirty || !projectID) return saveQueue;
  const d = saveData(),
    v = revision;
  saveQueue = saveQueue
    .catch(() => {})
    .then(() => api("/api/project", d))
    .then(() => {
      if (v === revision && d.id === projectID) {
        dirty = false;
        $("saveState").textContent = "草稿已保存";
      }
    })
    .catch((error) => {
      if (d.id === projectID)
        $("saveState").textContent = "草稿保存失败，可导出备份";
      throw error;
    });
  return saveQueue;
}
function changed() {
  dirty = true;
  revision++;
  checkSeq++;
  report = null;
  refresh = true;
  $("saveState").textContent = "正在保存…";
  displayResults();
  clearTimeout(saveTimer);
  saveTimer = setTimeout(safe(flushSave), 600);
}
function currentTime() {
  return playing ? baseTime + (ctx.currentTime - clockStart) * rate : time;
}
function clearVoice() {
  ScoreTimeline.silence();
  if (trackNode) {
    try {
      trackNode.stop();
    } catch {}
    trackNode = null;
  }
  HitAudio.stop();
}
function rebase(t) {
  time = t;
  baseTime = t;
  clockStart = ctx?.currentTime || 0;
  clearVoice();
  let lo = 0,
    hi = cues.length;
  while (lo < hi) {
    const m = (lo + hi) >> 1;
    if (cues[m].t < t - 0.003) lo = m + 1;
    else hi = m;
  }
  sfxCursor = lo;
  if (playing && track && t < track.duration) {
    trackNode = ctx.createBufferSource();
    trackNode.buffer = track;
    trackNode.playbackRate.value = rate;
    trackNode.connect(ctx.destination);
    trackNode.start(clockStart + Math.max(-t, 0) / rate, Math.max(t, 0));
  }
  if (playing) {
    for (const ev of cues) {
      if (ev.t >= t - 0.003) break;
      if (ev.end !== null && ev.end > t)
        HitAudio.trigger(ev, clockStart, rate, t - ev.t);
    }
    sfxTick(t);
  }
  refresh = true;
}
function playButton() {
  const b = $("play");
  b.innerHTML = ico(playing ? "pause" : "play") + (playing ? "暂停" : "播放");
  $("stageState").textContent = playing ? "播放中" : "已暂停";
  const small = $("previewPlay");
  small.innerHTML = ico(playing ? "pause" : "play");
  small.title = playing ? "暂停预览" : "播放预览";
  small.setAttribute("aria-label", small.title);
}
function pause() {
  if (playing) {
    time = currentTime();
    playing = false;
    clearVoice();
    refresh = true;
    playButton();
  }
}
async function toggle() {
  if (playing) {
    pause();
    return;
  }
  const version = openSeq;
  ctx ??= new AudioContext();
  const wake = ctx.resume();
  if (scorePending) await scorePending;
  else if (parseTimer != null) await parse();
  if (handPending) await handPending;
  if (showHands && chart.notes.length && !handPlan) return;
  if (version !== openSeq) return;
  if (!chart.notes.length && !track && !audioPending && !($("metro").checked && chart.bpm.length)) {
    toast("当前难度没有可播放的音符");
    return;
  }
  const seq = audioSeq, edit = revision;
  await wake;
  await HitAudio.load(ctx).catch((e) => toast(e.message || "未能载入音符音效"));
  if (audioPending) await audioPending;
  if (seq !== audioSeq || version !== openSeq || edit !== revision || playing) return;
  playing = true;
  rebase(time >= chart.duration - 0.01 ? chart.start : time);
  followPosition(time, true, true);
  playButton();
}
function seek(t, reveal = true) {
  const seconds = Number(t);
  rebase(
    Number.isFinite(seconds)
      ? Math.min(chart.duration, Math.max(chart.start, seconds))
      : chart.start,
  );
  followPosition(time, reveal, true);
}
function sfxTick(t) {
  if (!ctx) return;
  ScoreTimeline.tick(t);
  while (sfxCursor < cues.length && cues[sfxCursor].t <= t + 0.12 * rate) {
    const ev = cues[sfxCursor++];
    if (ev.t < t - 0.035 * rate) continue;
    const at = Math.max(ctx.currentTime, clockStart + (ev.t - baseTime) / rate);
    HitAudio.trigger(ev, at, rate);
  }
}
setInterval(() => {
  if (playing) sfxTick(currentTime());
}, 35);
function frame() {
  if (playing) {
    time = currentTime();
    if (time >= chart.duration) {
      pause();
      time = chart.duration;
    }
  }
  if ((playing || refresh) && !$("studio").hidden) {
    // Display the beat at the audio output, including device buffering.
    const stamp = playing && ctx.getOutputTimestamp?.();
    const audible =
      stamp && stamp.performanceTime > 0
        ? Math.min(
            time,
            Math.max(
              baseTime,
              baseTime +
                (stamp.contextTime -
                  clockStart +
                  (performance.now() - stamp.performanceTime) / 1000) *
                  rate,
            ),
          )
        : time;
    View.render($("ring"), chart, audible, flow, noteScale, touchFlow, {
      jacket: jacketImage,
      brightness: jacketBrightness,
      sensors: showSensors,
      rotateStars,
      labels: showSensorLabels,
      hands: handPlan,
    });
    updateScore(audible);
    followPosition(audible, playing);
    View.timeline($("density"), chart, time);
    ScoreTimeline.render(chart, audible);
    $("seek").value = time;
    $("clock").textContent = $("stageTime").textContent = fmt(time);
    $("currentBpm").textContent = bpmAt(chart, audible);
    refresh = false;
  }
  requestAnimationFrame(frame);
}
new ResizeObserver(() => {
  refresh = true;
}).observe($("ring"));
function audioStatus(status, title) {
  $("audioStatus").textContent = status;
  $("audioStatus").title = title || status;
  $("attach").innerHTML = ico("music") + (track ? "更换配乐" : "绑定配乐");
  $("attach").title = title || "选择本地音乐文件";
}
function queueAudio(loader) {
  const token = ++audioSeq;
  audioStatus("正在载入配乐…");
  const task = (async () => {
    try {
      await loader(token);
    } catch (error) {
      if (token === audioSeq) {
        audioStatus(
          track ? "沿用已绑定配乐" : "配乐载入失败，可重新绑定",
          trackLabel,
        );
        toast(error.message || "配乐载入失败");
      }
    }
  })();
  audioPending = task;
  task.finally(() => {
    if (audioPending === task) audioPending = null;
  });
  return task;
}
function applyTrack(decoded, ref, name) {
  track = decoded;
  ScoreTimeline.setTrack(decoded);
  trackLabel = name;
  audioRef = ref;
  audioStatus("已绑定 · " + fmt(decoded.duration, false), name + " · 点击更换");
  updateDuration();
  if (playing) rebase(currentTime());
}
function attachMusic(readBytes, name, rememberSong = true) {
  return queueAudio(async (token) => {
    const data = await readBytes();
    if (data.byteLength > 256 * 1024 ** 2)
      throw Error("配乐文件需在 256 MiB 以内");
    ctx ??= new AudioContext();
    const decoded = await ctx.decodeAudioData(data.slice(0));
    if (token !== audioSeq) return;
    const response = await fetch("/api/audio", {
      method: "POST",
      headers: { "Content-Type": "application/octet-stream" },
      body: data,
    });
    if (!response.ok) throw Error("配乐未保存，请检查文件大小与可用空间");
    const { key } = await response.json();
    if (token !== audioSeq) return;
    const ref = { kind: "user", key, name };
    applyTrack(decoded, ref, name);
    dirty = true;
    $("saveState").textContent = "正在保存配乐…";
    const pendingSave = flushSave();
    if (rememberSong && libraryID !== null)
      await api("/api/binding/" + libraryID, ref);
    await pendingSave;
  });
}
function noAudio() {
  audioSeq++;
  audioPending = null;
  audioRef = null;
  track = null;
  ScoreTimeline.setTrack(null);
  trackLabel = "";
  audioStatus("未绑定配乐");
}
function sourceSync() {
  const s = $("source");
  $("highlight").scrollTop = s.scrollTop;
  $("highlight").scrollLeft = s.scrollLeft;
  $("gutter").scrollTop = s.scrollTop;
}
let sourceLines = [], sourceCues = [], sourceCueIndex = -1;
let markedLine = null, markedNumber = null, markedCell = null;

function syntaxHtml(s) {
  const out = [];
  let i = 0;
  for (const m of s.matchAll(
    /\|\|[^\n]*|\([^)\n]*\)|\{[^}\n]*\}|\[[^\]\n]*\]|[1-8A-E][^,\s/\x60(){}]*/g,
  )) {
    out.push(esc(s.slice(i, m.index)));
    const v = m[0];
    const cls = v.startsWith("||")
      ? "tokcomment"
      : /^[({]/.test(v)
        ? "tokmeta"
        : /[pqws^v<>Vz-]/.test(v)
          ? "tokslide"
          : v.includes("h")
            ? "tokhold"
            : "toknum";
    out.push('<span class="' + cls + '">' + esc(v) + "</span>");
    i = m.index + v.length;
  }
  return out.join("") + esc(s.slice(i));
}

function paintSource() {
  sourceCues = [];
  sourceCueIndex = -1;
  markedLine = markedNumber = markedCell = null;
  sourceLines = $("source").value.split("\n");
  $("highlight").innerHTML = sourceLines.map(line => "<span>" + syntaxHtml(line) + "</span>").join("\n") + "\n";
  if ($("gutter").childElementCount !== sourceLines.length)
    $("gutter").innerHTML = sourceLines.map((_, i) =>
      '<button type="button" tabindex="' + (i ? -1 : 0) + '" data-line="' + (i + 1) + '" title="从第 ' + (i + 1) + ' 行播放">' + (i + 1) + '</button>'
    ).join("");
  sourceSync();
  cursor();
}

// Only expand a line into timed cells once it is reached. The textarea keeps
// its native caret, selection and undo history while its mirror shows the beat.
function markSourceCue(index) {
  markedCell?.classList.remove("current-cell");
  markedLine?.classList.remove("current-line");
  markedNumber?.classList.remove("current-line");
  markedLine = markedNumber = markedCell = null;
  if (index < 0) return;
  const [, number, cell] = sourceCues[index];
  const line = $("highlight").children[number - 1];
  if (!line) return;
  if (!line.hasAttribute("data-cells")) {
    const raw = sourceLines[number - 1];
    const comment = raw.indexOf("||");
    const body = comment < 0 ? raw : raw.slice(0, comment);
    const cells = body.match(/[^,\x60]*[,\x60]|[^,\x60]+$/g) || [];
    line.innerHTML = cells.map(s => "<span>" + syntaxHtml(s) + "</span>").join("")
      + (comment < 0 ? "" : syntaxHtml(raw.slice(comment)));
    line.dataset.cells = "";
  }
  markedLine = line;
  markedNumber = $("gutter").children[number - 1];
  markedCell = line.children[cell];
  markedLine.classList.add("current-line");
  markedNumber?.classList.add("current-line");
  markedCell?.classList.add("current-cell");
}

function followPosition(seconds, reveal, force = false, explicit = false) {
  if ($("codePane").hidden || $("studio").hidden) return;
  // No DOM work between successive score positions, at any refresh rate.
  if (!force && sourceCueIndex >= 0 && seconds >= sourceCues[sourceCueIndex][0]
      && (sourceCueIndex + 1 === sourceCues.length || seconds < sourceCues[sourceCueIndex + 1][0])) return;
  let lo = 0, hi = sourceCues.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (sourceCues[mid][0] <= seconds) lo = mid + 1;
    else hi = mid;
  }
  const index = lo - 1;
  if (index !== sourceCueIndex) {
    sourceCueIndex = index;
    markSourceCue(index);
  }
  if (!reveal || (!explicit && !$("followSource").checked) || !markedCell) return;
  const box = $("source");
  const viewport = box.getBoundingClientRect(), rect = markedCell.getBoundingClientRect();
  const top = rect.top - viewport.top, left = rect.left - viewport.left;
  const margin = Math.min(rect.height, box.clientHeight / 5);
  if (top < margin || top + rect.height > box.clientHeight - margin)
    box.scrollTop += top - box.clientHeight * 0.35;
  if (left < 2 || left + Math.min(rect.width, box.clientWidth - 16) > box.clientWidth - 4)
    box.scrollLeft += left - Math.min(30, box.clientWidth / 8);
  sourceSync();
}
function cursor() {
  const s = $("source"),
    p = s.value.slice(0, s.selectionStart);
  $("cursor").textContent =
    "行 " + p.split("\n").length + " · 列 " + (p.length - p.lastIndexOf("\n"));
}
function loadSource() {
  const s = $("source");
  s.value = doc.get("inote_" + diff) || "";
  const head = s.value.match(/^(?:\s+|\|\|[^\n]*|\([^)]+\)|\{[^}]+\})*/)[0]
    .length;
  s.setSelectionRange(head, head);
  s.scrollTop = s.scrollLeft = 0;
  paintSource();
}
function bpmAt(score, seconds) {
  const points = score.bpm;
  let lo = 0, hi = points.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (points[mid][0] <= seconds) lo = mid + 1;
    else hi = mid;
  }
  return points[Math.max(0, lo - 1)]?.[1] ?? "—";
}
function chartDesigner() {
  return doc.get("des_" + diff)?.trim() || doc.get("des")?.trim() || "未署名";
}
function difficultyLabel(d) {
  const level = doc.get("lv_" + d)?.trim();
  return names[d] + (level ? "  " + level : "");
}
function summary() {
  $("songTitle").textContent = doc.get("title") || "未命名谱面";
  $("songArtist").textContent = doc.get("artist") || "未填写艺术家";
  $("songDesigner").textContent = $("songDesigner").title = "谱师　" + chartDesigner();
  options(
    $("difficulty"),
    difficultyKeys().map((d) => [d, difficultyLabel(d)]),
  );
  $("difficulty").value = String(diff);
  $("diffTag").textContent = names[diff];
}
function difficultyKeys() {
  return [1, 2, 3, 4, 5, 6, 7].filter(
    (d) =>
      doc.has("inote_" + d) &&
      ((doc.get("inote_" + d) || "").trim() || d === diff),
  );
}
async function parse(jump = null) {
  const v = revision,
    key = ++loadSeq;
  clearTimeout(parseTimer);
  let next;
  try {
    next = await api("/api/preview", payload());
  } catch (e) {
    next = {
      notes: [],
      paths: {},
      start: 0,
      duration: 1,
      bpm: [],
      syntax: [{ line: 1, col: 1, t: 0, word: "", message: e.message }],
    };
  }
  if (v !== revision || key !== loadSeq) return;
  parseTimer = null;
  chart = View.prepare(next);
  markSourceCue(-1);
  sourceCues = next.sourceCues || [];
  sourceCueIndex = -1;
  const planning = loadHandPlan();
  chart.scoreDuration = chart.duration;
  updateDuration();
  $("seek").min = chart.start;
  $("seek").max = chart.duration;
  seek(jump ?? time, false);
  const c = {};
  chart.notes.forEach((n) => {
    const k = { star: "tap", touchhold: "touch" }[n.kind] || n.kind;
    c[k] = (c[k] || 0) + 1;
  });
  $("counts").textContent = ["tap", "hold", "slide", "touch"]
    .map((k) => k.toUpperCase() + " " + (c[k] || 0))
    .join("　·　");
  displayResults();
  await planning;
}
function updateDuration() {
  if (chart.scoreDuration == null) return;
  chart.duration = Math.max(chart.scoreDuration, track?.duration || 0);
  $("endTime").textContent = fmt(chart.duration, false);
  $("seek").max = chart.duration;
  refresh = true;
}
async function openDoc(text, want, id, sourceLabel, at = null, binding = {}) {
  const ticket = binding.ticket ?? ++openSeq;
  if (ticket !== openSeq) return false;
  const incoming = splitDoc(text);
  await flushSave();
  if (ticket !== openSeq) return false;
  pause();
  noAudio();
  jacketSeq++;
  jacketPending = null;
  applyJacket(null, null);
  libraryID = binding.songId ?? null;
  clearTimeout(parseTimer);
  doc = incoming;
  const has = (n) => !!doc.get("inote_" + n)?.trim();
  diff = has(want) ? Number(want) : [5, 6, 4, 3, 2, 1, 7].find(has);
  projectID = id || crypto.randomUUID();
  label = sourceLabel;
  revision++;
  checkSeq++;
  report = null;
  dirty = false;
  loadSource();
  summary();
  $("saveState").textContent = sourceLabel;
  showPage("studio");
  showTab(false);
  const loading = binding.readBytes
    ? attachMusic(binding.readBytes, binding.name, false)
    : restoreMusic(incoming, binding);
  scorePending = parse(at ?? Math.min(0, payload().first));
  const jacketLoad = loadJacket(incoming, binding);
  await Promise.all([scorePending, loading, jacketLoad]);
  if (ticket !== openSeq) return false;
  scorePending = null;
  playButton();
  return true;
}
function showTab(check) {
  $("codePane").hidden = check;
  $("checkPane").hidden = !check;
  $("codeTab").classList.toggle("active", !check);
  $("checkTab").classList.toggle("active", check);
  if (!check) {
    sourceSync();
    followPosition(time, playing, true);
  }
}
function showPage(id) {
  if (id !== "studio") pause();
  for (const [view, button] of [
    ["studio", "navStudio"],
    ["library", "navLibrary"],
    ["drafts", "navDrafts"],
  ]) {
    $(view).hidden = id !== view;
    $(button).classList.toggle("selected", id === view);
  }
  refresh = true;
}
$("source").addEventListener("pointerdown", pause);
$("gutter").addEventListener("keydown", (ev) => {
  const target = ev.key === "ArrowDown" ? ev.target.nextElementSibling
    : ev.key === "ArrowUp" ? ev.target.previousElementSibling : null;
  if (!target) return;
  ev.preventDefault();
  target.focus({preventScroll: true});
  const row = target.getBoundingClientRect(), box = $("source").getBoundingClientRect();
  if (row.top < box.top) $("source").scrollTop += row.top - box.top;
  if (row.bottom > box.bottom) $("source").scrollTop += row.bottom - box.bottom;
  sourceSync();
});
$("gutter").addEventListener("focusin", (ev) => {
  const current = $("gutter").querySelector('[tabindex="0"]');
  if (current) current.tabIndex = -1;
  ev.target.tabIndex = 0;
});
on("gutter", "click", async (ev) => {
  const button = ev.target.closest("button[data-line]");
  if (!button) return;
  const current = openSeq, edit = revision, number = Number(button.dataset.line);
  if (scorePending) await scorePending;
  if (parseTimer != null) await parse();
  if (current !== openSeq || edit !== revision) return;
  const at = chart.lineTimes?.[number - 1];
  if (at == null) return toast("这一行没有可播放的谱面位置");
  seek(at);
  if (!playing) await toggle();
});
on("followSource", "change", () => followPosition(time, true, true));
async function inspectSeek(seconds, note) {
  const ticket = openSeq, edit = revision, previous = chart;
  if (scorePending) await scorePending;
  if (parseTimer != null) await parse();
  if (ticket !== openSeq || edit !== revision) return;
  showTab(false);
  seek(seconds);
  followPosition(time,true,true,true);
  const cue = sourceCues[sourceCueIndex];
  if (!cue) return;
  const hit = previous === chart && note;
  const line = hit ? hit.line : cue[1];
  const column = hit ? hit.col-1 : markedCell
    ? Array.from(markedLine.children).slice(0,cue[2]).reduce((n,el)=>n+el.textContent.length,0) : 0;
  const index = sourceLines.slice(0,line-1).reduce((n,text)=>n+text.length+1,0)+column;
  $("source").setSelectionRange(index,index);
}
ScoreTimeline.attach();
on("source", "input", () => {
  pause();
  doc.set("inote_" + diff, $("source").value);
  changed();
  paintSource();
  clearTimeout(parseTimer);
  parseTimer = setTimeout(
    safe(() => parse()),
    200,
  );
});
$("source").addEventListener("scroll", sourceSync);
for (const e of ["keyup", "click", "select"])
  $("source").addEventListener(e, cursor);
on("difficulty", "change", async () => {
  pause();
  diff = Number($("difficulty").value);
  revision++;
  checkSeq++;
  report = null;
  loadSource();
  summary();
  const pending = (scorePending = parse(Math.min(0, payload().first)));
  await pending;
  if (scorePending === pending) scorePending = null;
});
for (const b of document.querySelectorAll("[data-note]"))
  b.onclick = () => {
    const n = +$("lane").value,
      end = ((n + 3) % 8) + 1;
    const token =
      {
        tap: n,
        hold: n + "h[4:1]",
        slide: n + "-" + end + "[4:1]",
        touch: "A" + n,
      }[b.dataset.note] + ",";
    $("source").focus();
    document.execCommand("insertText", false, token);
  };
on("codeTab", "click", () => showTab(false));
on("checkTab", "click", () => showTab(true));
on("play", "click", toggle);
on("previewPlay", "click", toggle);
on("reset", "click", () => seek(chart.start));
on("seek", "input", () => seek($("seek").value));
on("rate", "change", () => {
  const t = currentTime();
  rate = +$("rate").value;
  rebase(t);
  if (showHands) loadHandPlan();
  saveSettings();
});
on("flow", "input", () => {
  flow = +$("flow").value;
  showFlow();
  refresh = true;
});
on("flow", "change", saveSettings);
function showJacketBrightness() {
  $("jacketBrightness").value = jacketBrightness;
  $("jacketValue").textContent = jacketBrightness + "%";
}
on("jacketBrightness", "input", () => {
  jacketBrightness = +$("jacketBrightness").value;
  showJacketBrightness();
  refresh = true;
});
on("jacketBrightness", "change", saveSettings);
on("chooseJacket", "click", () => $("jacketFile").click());
function syncSensorSwitches() {
  $("rotateStars").checked = rotateStars;
  $("handOverlay").checked = showHands;
  $("sensorOverlay").checked = showSensors;
  $("sensorLabels").checked = showSensorLabels;
  $("sensorLabels").disabled = !showSensors;
}
$("handOverlay").closest("label").addEventListener("click", e => e.stopPropagation());
on("handOverlay", "change", () => {
  showHands = $("handOverlay").checked;
  loadHandPlan();
  saveSettings();
});
for (const id of ["sensorOverlay", "sensorLabels", "rotateStars"]) {
  $(id)
    .closest("label")
    .addEventListener("click", (event) => event.stopPropagation());
  on(id, "change", () => {
    showSensors = $("sensorOverlay").checked;
    rotateStars = $("rotateStars").checked;
    showSensorLabels = $("sensorLabels").checked;
    syncSensorSwitches();
    refresh = true;
    saveSettings();
  });
}
on("touchFlow", "change", () => {
  touchFlow = +$("touchFlow").value;
  refresh = true;
  saveSettings();
});
on("noteSize", "change", () => {
  noteScale = +$("noteSize").value / 100;
  refresh = true;
  saveSettings();
});
let settingsWrites = Promise.resolve();
function saveSettings() {
  const values = {
    flow,
    layout: WorkspaceLayout.settings(),
    touchFlow,
    sensors: showSensors,
    rotateStars,
    sensorLabels: showSensorLabels,
    metronome: $("metro").checked,
    hands: showHands,
    jacketBrightness,
    scale: noteScale,
    rate,
    hits: { ...hitPrefs },
  };
  settingsWrites = settingsWrites
    .catch(() => {})
    .then(() => api("/api/settings", values))
    .catch(() => toast("播放设置保存失败"));
}
const hitTypes = {
  tap: "sfxTap",
  slide: "sfxSlide",
  touch: "sfxTouch",
  br: "sfxBreak",
};
function showHitPrefs() {
  HitAudio.configure(hitPrefs);
  $("sfx").setAttribute("aria-checked", String(hitPrefs.enabled));
  $("sfxState").textContent = hitPrefs.enabled ? "开" : "关";
  $("sfxVolume").value = hitPrefs.volume;
  $("sfxVolumeValue").textContent = hitPrefs.volume + "%";
  for (const [key, id] of Object.entries(hitTypes))
    $(id).checked = hitPrefs[key];
}
function toggleHitPanel(open) {
  $("sfxPanel").hidden = !open;
  $("sfxSettings").setAttribute("aria-expanded", String(open));
}
on("sfx", "click", () => {
  hitPrefs.enabled = !hitPrefs.enabled;
  showHitPrefs();
  saveSettings();
});
on("sfxSettings", "click", () => toggleHitPanel($("sfxPanel").hidden));
on("sfxVolume", "input", () => {
  hitPrefs.volume = Number($("sfxVolume").value);
  showHitPrefs();
});
on("sfxVolume", "change", saveSettings);
for (const [key, id] of Object.entries(hitTypes))
  on(id, "change", () => {
    hitPrefs[key] = $(id).checked;
    showHitPrefs();
    saveSettings();
  });
document.addEventListener("pointerdown", (e) => {
  if (!$("soundTools").contains(e.target)) toggleHitPanel(false);
});
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && !$("sfxPanel").hidden) {
    toggleHitPanel(false);
    $("sfxSettings").focus();
  }
});
on("expand", "click", () =>
  document.fullscreenElement
    ? document.exitFullscreen()
    : document.querySelector(".preview").requestFullscreen(),
);
on("stage", "click", () => {
  if (document.fullscreenElement) return toggle();
});
document.addEventListener("fullscreenchange", () => {
  if (document.fullscreenElement) $("stage").focus();
  refresh = true;
});
on("attach", "click", () => $("audioFile").click());
on("audioFile", "change", async () => {
  const f = $("audioFile").files[0];
  $("audioFile").value = "";
  if (f) {
    await attachMusic(() => f.arrayBuffer(), f.name);
  }
});
const kinds = {
  Overlap: ["叠键", "检查同一区域的连打间隔或 Hold 占用。"],
  SlideHeadTap: ["外键无理", "检查 Slide 启动时同键的 Tap 或 Hold。"],
  TapOnSlide: ["撞尾无理", "检查划过该区域时是否会提前触发音符。"],
  SlideTooFast: ["内屏无理", "检查被提前触发的 Slide 判定区。"],
  MultiTouch: ["多押无理", "重新分配同时占用的按键、Touch 与 Slide。"],
};
function jump(item, t) {
  pause();
  seek(t ?? item.t);
  showTab(false);
  const s = $("source"),
    lines = s.value.split("\n"),
    off =
      lines.slice(0, item.line - 1).reduce((a, x) => a + x.length + 1, 0) +
      Math.max(0, item.col - 1);
  s.focus();
  s.setSelectionRange(off, off + (item.word?.length || 1));
  s.scrollTop = Math.max(0, (item.line - 3) * 23);
  s.scrollLeft = Math.max(0, (item.col - 13) * 7.8);
  sourceSync();
  cursor();
}
function displayResults() {
  const box = $("results");
  box.replaceChildren();
  const syntax = report?.syntax || chart.syntax || [],
    records = report?.records || [];
  $("reportCount").textContent = syntax.length || records.length || "";
  if (!syntax.length && !records.length) {
    const d = document.createElement("div");
    d.className = "empty";
    d.innerHTML = report
      ? "<h3>本次检测未发现无理</h3>已完成当前难度的静态检查和 180 Hz 动作模拟。"
      : "<h3>检查当前难度</h3>可定位叠键、撞尾、外键、内屏和多押配置。编辑后重新运行以更新结果。";
    box.append(d);
    return;
  }
  const rows = syntax.length
    ? syntax.map((s) => ({
        item: s,
        title: "语法问题",
        detail: s.message,
        phase: "语法",
        t: s.t,
      }))
    : records.map((r) => {
        const item = r.items[0],
          k = kinds[r.type] || [r.type, ""];
        let detail = r.items
          .map((x) => x.word + " (L" + x.line + " C" + x.col + ")")
          .join(" × ");
        if (r.ms != null) detail += " · " + r.ms + " ms";
        if (r.hands) detail += " · " + r.hands + " 手";
        return {
          item,
          title: k[0],
          detail: detail + "。" + k[1],
          phase: r.phase === "static" ? "静态" : "动态",
          areas: r.areas,
          t: r.t,
        };
      });
  rows.forEach((r) => {
    const b = document.createElement("button");
    b.className = "report";
    b.innerHTML =
      '<strong><span class="chip">' +
      r.phase +
      "</span>" +
      esc(r.title) +
      "　" +
      fmt(r.t) +
      "</strong><small>" +
      esc(r.detail) +
      "</small>";
    b.onclick = () => jump(r.item, r.t);
    box.append(b);
    if (r.areas?.length) {
      const trace = document.createElement("details");
      trace.className = "sensorTrace";
      const summary = document.createElement("summary");
      summary.textContent = "查看 " + r.areas.length + " 个判定区的触发记录";
      trace.append(summary);
      for (const area of r.areas) {
        const row = document.createElement("div");
        row.textContent =
          area.area +
          "　" +
          (area.cause === "skipped"
            ? "跳区"
            : fmt(area.time) +
              "　" +
              area.cause.note +
              "（第 " +
              area.cause.line +
              " 行）");
        trace.append(row);
      }
      box.append(trace);
    }
  });
}
on("runCheck", "click", async () => {
  const key = ++checkSeq,
    v = revision,
    b = $("runCheck");
  b.disabled = true;
  b.textContent = "检测中…";
  try {
    const r = await api("/api/check", payload());
    if (key === checkSeq && v === revision) {
      report = r;
      displayResults();
    }
  } finally {
    b.disabled = false;
    b.innerHTML = ico("pulse") + "运行检测";
  }
});
