"use strict";
let catalog = [],
  page = 0,
  filtered = [];
const pageSize = 20;
let catalogPromise;
function getCatalog() {
  return (catalogPromise ??= api("/library/catalog.json").catch((e) => {
    catalogPromise = null;
    throw e;
  }));
}
function matchSong(entries, data, explicitID) {
  const id =
    explicitID ?? (data.get("shortid") ? Number(data.get("shortid")) : null);
  if (id !== null) {
    const hit = entries.find((x) => x.id === id);
    if (hit) return hit;
  }
  if (!data.get("artist")) return null;
  const hits = entries.filter(
    (x) => x.title === data.get("title") && x.artist === data.get("artist"),
  );
  return hits.length === 1 ? hits[0] : null;
}
function restoreMusic(data, binding) {
  return queueAudio(async (token) => {
    let ref = binding.ref || null;
    audioRef = ref;
    const entries = await getCatalog();
    if (token !== audioSeq) return;
    const song = matchSong(entries, data, ref?.kind === "library" ? ref.id : binding.songId);
    libraryID = song?.id ?? null;
    if (!ref && song) {
      const preferred = await api("/api/binding/" + song.id);
      ref = preferred.key
        ? preferred
        : song.audio
          ? { kind: "library", id: song.id }
          : null;
    }
    if (token !== audioSeq) return;
    if (
      !ref &&
      data.get("title") === "折光回路 · Prism Circuit" &&
      data.get("artist") === "Orbit Studio"
    )
      ref = { kind: "demo" };
    audioRef = ref;
    if (!ref) {
      audioStatus(song ? "此谱暂缺配乐" : "未绑定配乐");
      return;
    }
    let path, name;
    if (ref.kind === "user" && /^[a-f0-9]{64}$/.test(ref.key)) {
      path = "/api/audio/" + ref.key;
      name = ref.name || "自选配乐";
    } else if (ref.kind === "demo") {
      path = "/ui/demo.wav";
      name = "折光回路 · 原创配乐";
    } else if (ref.kind === "library" && song?.audio && ref.id === song.id) {
      path =
        "/library/" + song.audio.split("/").map(encodeURIComponent).join("/");
      name = song.title + " · 曲库音轨";
    } else {
      audioStatus("找不到已绑定的配乐");
      return;
    }
    const r = await fetch(path);
    if (!r.ok) throw Error("本地配乐文件缺失");
    const bytes = await r.arrayBuffer();
    if (token !== audioSeq) return;
    ctx ??= new AudioContext();
    const decoded = await ctx.decodeAudioData(bytes);
    if (token === audioSeq) applyTrack(decoded, ref, name);
  });
}
function applyJacket(image, ref) {
  jacketImage = image;
  jacketRef = ref;
  const thumb = $("jacketThumb");
  if (thumb) {
    if (image) thumb.src = image.src;
    else thumb.removeAttribute("src");
    thumb.hidden = !image;
  }
  refresh = true;
}
function loadJacket(data, binding) {
  const token = ++jacketSeq;
  const task = (async () => {
    let ref = binding.jacketRef || null;
    if (ref && !binding.readJacket) jacketRef = ref;
    try {
      if (binding.readJacket) {
        const bytes = await binding.readJacket();
        if (token !== jacketSeq) return;
        const res = await fetch("/api/jacket", {
          method: "POST",
          headers: { "Content-Type": "application/octet-stream" },
          body: bytes,
        });
        const body = await res.json();
        if (!res.ok) throw Error(body.error || "曲绘未保存");
        ref = { kind: "user", key: body.key, name: binding.jacketName };
      }
      if (token !== jacketSeq) return;
      let song;
      if (!ref && data.get("title") === "折光回路 · Prism Circuit" &&
          data.get("artist") === "Orbit Studio")
        ref = { kind: "demo" };
      if (!ref || ref.kind === "library") {
        song = matchSong(await getCatalog(), data, ref?.id ?? binding.songId);
        if (token !== jacketSeq) return;
        if (!ref && song?.jacket) ref = { kind: "library", id: song.id };
      }
      if (!ref) return;
      if (!binding.readJacket) jacketRef = ref;
      let url;
      if (ref.kind === "user" && /^[a-f0-9]{64}$/.test(ref.key)) {
        url = "/api/jacket/" + ref.key;
      } else if (ref.kind === "demo") {
        url = "/ui/demo-jacket.jpg";
      } else if (ref.kind === "library" && song?.jacket && song.id === ref.id) {
        url = "/library/" + song.jacket.split("/").map(encodeURIComponent).join("/");
      } else {
        throw Error("找不到已绑定的曲绘");
      }
      const image = new Image();
      image.src = url;
      await image.decode();
      if (token !== jacketSeq) return;
      applyJacket(image, ref);
      if (binding.readJacket) {
        dirty = true;
        revision++;
        $("saveState").textContent = "正在保存曲绘…";
        await flushSave();
      }
    } catch (error) {
      if (token === jacketSeq) toast("曲绘载入失败：" + (error.message || "无法读取图片"));
    }
  })();
  jacketPending = task;
  task.finally(() => {
    if (jacketPending === task) jacketPending = null;
  });
  return task;
}
function populateLibrary() {
  const q = $("search").value.trim().normalize("NFKC").toLowerCase(),
    style = $("styleFilter").value,
    version = $("version").value,
    diff = +$("diffFilter").value;
  filtered = catalog.filter(
    (x) =>
      (!style || x.type === style) &&
      (!version || x.version === version) &&
      (!diff || x.diffs.includes(diff)) &&
      [x.title, x.artist, x.id]
        .join(" ")
        .normalize("NFKC")
        .toLowerCase()
        .includes(q),
  );
  const total = filtered.length;
  page = Math.max(0, Math.min(page, Math.ceil(total / pageSize) - 1));
  const start = page * pageSize,
    rows = filtered.slice(start, start + pageSize);
  $("catalog").innerHTML = rows.length
    ? rows
        .map((x) => {
          const diffs = x.diffs
            .filter((d) => !diff || d === diff)
            .map(
              (d) =>
                '<button data-id="' +
                x.id +
                '" data-d="' +
                d +
                '" class="' +
                (d === 6 ? "white" : "") +
                '">' +
                names[d] +
                " " +
                esc(x.levels[d]) +
                "</button>",
            )
            .join("");
          return (
            '<div class="librow"><div><strong>' +
            esc(x.title) +
            "</strong><small>" +
            esc(x.artist) +
            (x.audio ? "" : "　· 暂缺曲库配乐") +
            "</small></div><span>" +
            esc(x.version) +
            "</span><span>" +
            x.type +
            " · " +
            (x.localId ? "Wiki " + Math.abs(x.id) : "#" + x.id) +
            '</span><div class="diffs">' +
            diffs +
            "</div></div>"
          );
        })
        .join("")
    : '<div class="empty">没有匹配的谱面。</div>';
  $("rangeText").textContent = total
    ? start + 1 + "–" + (start + rows.length) + " / " + total + " 个条目"
    : "0 个条目";
  $("prev").disabled = page === 0;
  $("next").disabled = start + pageSize >= total;
}
async function libPage() {
  showPage("library");
  if (!catalog.length) {
    catalog = await getCatalog();
    const ver = [...new Set(catalog.map((s) => s.version))];
    options($("version"), [["", "全部版本"], ...ver.map((v) => [v, v])]);
    const count = (d) => catalog.filter((x) => x.diffs.includes(d)).length;
    $("libStats").textContent =
      count(5).toLocaleString() +
      " 张紫谱 · " +
      count(6).toLocaleString() +
      " 张白谱 · " +
      catalog.filter((x) => x.audio).length.toLocaleString() +
      " 条目附配乐";
  }
  populateLibrary();
}
on("catalog", "click", async (e) => {
  const b = e.target.closest("[data-id]");
  if (!b) return;
  const ticket = ++openSeq;
  const x = catalog.find((x) => x.id === Number(b.dataset.id));
  const r = await fetch("/library/" + encodeURIComponent(x.file));
  if (!r.ok) throw Error("本地谱面文件缺失");
  await openDoc(
    await r.text(),
    +b.dataset.d,
    null,
    "本地曲库 · " + x.version,
    null,
    { songId: x.id, ticket },
  );
});
on("navLibrary", "click", libPage);
on("navStudio", "click", () => showPage("studio"));
on("prev", "click", () => {
  page--;
  populateLibrary();
});
on("next", "click", () => {
  page++;
  populateLibrary();
});
for (const id of ["search", "styleFilter", "version", "diffFilter"])
  on(id, id === "search" ? "input" : "change", () => {
    page = 0;
    populateLibrary();
  });
on("navDrafts", "click", async () => {
  await flushSave();
  showPage("drafts");
  const list = await api("/api/projects");
  $("draftList").innerHTML = list.length
    ? list
        .map(
          (x) =>
            '<button class="draftrow" data-project="' +
            esc(x.id) +
            '"><b>' +
            esc(x.title) +
            "</b><small>" +
            new Date(x.saved * 1000).toLocaleString("zh-CN") +
            "</small></button>",
        )
        .join("")
    : '<div class="empty"><h3>尚无草稿</h3>新建谱面或修改任意谱面后，草稿会自动保存在这台电脑上。</div>';
});
on("draftList", "click", async (e) => {
  const id = e.target.closest("[data-project]")?.dataset.project;
  if (!id) return;
  const ticket = ++openSeq;
  const d = await api("/api/project/" + id);
  await openDoc(d.text, d.diff, d.id, "本地草稿", null, {
    songId: d.libraryID,
    ref: d.audioRef,
    jacketRef: d.jacketRef,
    ticket,
  });
});
function formRow(label, id, value, type = "text", extra = "") {
  return (
    "<label>" +
    label +
    '<input id="' +
    id +
    '" type="' +
    type +
    '" value="' +
    esc(value) +
    '" ' +
    extra +
    "></label>"
  );
}
on("newChart", "click", () => {
  modal(
    "新建谱面",
    '<form id="newForm" class="form">' +
      formRow("曲名", "nt", "未命名谱面", "text", 'required maxlength="200"') +
      formRow("谱师", "newDesigner", "", "text", 'placeholder="选填"') +
      formRow(
        "BPM",
        "nb",
        150,
        "number",
        'required min="1" max="10000" step="any"',
      ) +
      '<label>难度<select id="nd"><option value="5">MASTER 紫谱</option><option value="6">Re:MASTER 白谱</option></select></label><button class="primary">创建</button></form>',
  );
  $("newForm").onsubmit = (e) => {
    e.preventDefault();
    safe(async () => {
      const d = +$("nd").value,
        title = $("nt").value,
        bpm = $("nb").value,
        designer = $("newDesigner").value.trim();
      $("dialog").close();
      const opened = await openDoc(
        "&title=" +
          title +
          (designer ? "\n&des=" + designer : "") +
          "\n&wholebpm=" +
          bpm +
          "\n&first=0\n&lv_" +
          d +
          "=1\n&inote_" +
          d +
          "=(" +
          bpm +
          "){4}\n1,2,3,4,\nE",
        d,
        null,
        "新建谱面",
      );
      if (!opened) return;
      changed();
      await flushSave();
      $("source").focus();
    })();
  };
});
on("metadata", "click", () => {
  const extra = [5, 6].filter((d) => !doc.get("inote_" + d)?.trim());
  modal(
    "谱面信息",
    '<form id="metaForm" class="form">' +
      formRow("曲名", "mt", doc.get("title"), "text", "required") +
      formRow("艺术家", "ma", doc.get("artist")) +
      formRow("默认谱师", "metaDesigner", doc.get("des")) +
      formRow("当前难度谱师", "diffDesigner", doc.get("des_" + diff), "text", 'placeholder="沿用默认谱师"') +
      formRow("当前难度等级", "ml", doc.get("lv_" + diff)) +
      formRow(
        "当前难度首音偏移（秒）",
        "mf",
        payload().first,
        "number",
        'required step=".001" min="-3600" max="3600"',
      ) +
      (extra.length
        ? '<label>添加难度<select id="addDiff"><option value="">保留当前难度</option>' +
          extra
            .map(
              (d) => '<option value="' + d + '">新增 ' + names[d] + "</option>",
            )
            .join("") +
          "</select></label>"
        : "") +
      '<button class="primary">保存</button></form>',
  );
  $("metaForm").onsubmit = (e) => {
    e.preventDefault();
    safe(async () => {
      pause();
      doc.set("title", $("mt").value);
      doc.set("artist", $("ma").value);
      for (const [key, input] of [["des", "metaDesigner"], ["des_" + diff, "diffDesigner"]]) {
        const name = $(input).value.trim();
        if (name) doc.set(key, name);
        else doc.delete(key);
      }
      doc.set("lv_" + diff, $("ml").value);
      doc.set("first_" + diff, $("mf").value);
      const d = +$("addDiff")?.value;
      if (d) {
        diff = d;
        doc.set(
          "inote_" + d,
          "(" + (chart.bpm[0]?.[1] || 150) + "){4}\n1,2,3,4,\nE",
        );
        doc.set("lv_" + d, "1");
        loadSource();
      }
      $("dialog").close();
      summary();
      changed();
      await parse();
    })();
  };
});
function decode(bytes) {
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder("shift-jis").decode(bytes);
  }
}
const audioExt = /\.(ogg|opus|wav|mp3|m4a|mp4|aac|flac|webm|aiff?)$/i;
const jacketExt = /\.(jpe?g|png|webp)$/i;
function pickJacket(paths, chartName) {
  const stem = (name) => name.split("/").pop().replace(/\.[^.]+$/, "").normalize("NFKC").toLowerCase();
  for (const match of ["jacket", "bg", "cover", stem(chartName)]) {
    const hit = paths.find((name) => stem(name) === match);
    if (hit) return hit;
  }
  return paths.length === 1 ? paths[0] : null;
}
async function choose(entries, ticket) {
  if (ticket !== openSeq) return;
  if (!entries.length) throw Error("未找到谱面文件");
  async function use(e) {
    const data = await e.text();
    const song = matchSong(await getCatalog(), splitDoc(data), null);
    await openDoc(data, 5, null, "已导入 · " + e.name, null, {
      songId: song?.id,
      readBytes: e.audio,
      name: e.track,
      jacketName: e.jacket,
      readJacket: e.readJacket,
      ticket,
    });
  }
  if (entries.length === 1) return use(entries[0]);
  modal(
    "选择要打开的谱面",
    '<div id="importChoices">' +
      entries
        .map(
          (e, i) =>
            '<button class="draftrow" data-entry="' +
            i +
            '">' +
            esc(e.name) +
            "</button>",
        )
        .join("") +
      "</div>",
  );
  $("importChoices").onclick = safe(async (ev) => {
    const b = ev.target.closest("[data-entry]");
    if (b) {
      $("dialog").close();
      await use(entries[+b.dataset.entry]);
    }
  });
}
async function importFiles(files) {
  const list = [...files],
    entries = [],
    audioFiles = list.filter((f) => audioExt.test(f.name)),
    imageFiles = list.filter((f) => jacketExt.test(f.name)),
    looseCharts = list.filter((f) => /\.(txt|simai)$/i.test(f.name));
  const includesCharts = looseCharts.length || list.some((f) => /\.(zip|adx)$/i.test(f.name));
  if (!includesCharts && (audioFiles.length || imageFiles.length)) {
    if (audioFiles.length > 1 || imageFiles.length > 1)
      throw Error("请为当前谱面各选择一份配乐或曲绘");
    const jobs = [];
    if (audioFiles.length)
      jobs.push(attachMusic(() => audioFiles[0].arrayBuffer(), audioFiles[0].name));
    if (imageFiles.length)
      jobs.push(loadJacket(doc, { readJacket: () => imageFiles[0].arrayBuffer(), jacketName: imageFiles[0].name }));
    await Promise.all(jobs);
    return;
  }
  const ticket = ++openSeq;
  const base = (f) =>
    f.name
      .replace(/\.[^.]+$/, "")
      .normalize("NFKC")
      .toLowerCase();
  for (const f of list) {
    if (/\.(zip|adx)$/i.test(f.name)) {
      const bytes = new Uint8Array(await f.arrayBuffer()),
        namesIn = [];
      fflate.unzipSync(bytes, {
        filter: (info) => {
          namesIn.push(info.name);
          return false;
        },
      });
      const read = (name) => {
        const data = fflate.unzipSync(bytes, {
          filter: (i) => i.name === name,
        })[name];
        if (!data) throw Error("压缩包中缺少 " + name);
        return data;
      };
      for (const chartPath of namesIn.filter(
        (n) => /(^|\/)maidata\.txt$/i.test(n) && !n.startsWith("__MACOSX/"),
      )) {
        const folder = chartPath.slice(0, chartPath.lastIndexOf("/") + 1);
        const matches = namesIn.filter(
          (n) =>
            n.slice(0, n.lastIndexOf("/") + 1) === folder && audioExt.test(n),
        );
        const music =
          matches.find((n) => /(^|\/)track\./i.test(n)) ||
          (matches.length === 1 ? matches[0] : null);
        const jacket = pickJacket(namesIn.filter((n) =>
          n.slice(0, n.lastIndexOf("/") + 1) === folder && jacketExt.test(n)), chartPath);
        entries.push({
          jacket: jacket?.split("/").pop(),
          readJacket: jacket ? () => read(jacket) : null,
          name: folder ? folder + "maidata.txt" : f.name,
          text: () => decode(read(chartPath)),
          track: music,
          audio: music
            ? () => {
                const a = read(music);
                return a.buffer.slice(
                  a.byteOffset,
                  a.byteOffset + a.byteLength,
                );
              }
            : null,
        });
      }
    } else if (/\.(txt|simai)$/i.test(f.name)) {
      const audio =
        looseCharts.length === 1 && audioFiles.length === 1
          ? audioFiles[0]
          : audioFiles.find((a) => base(a) === base(f));
      const folder = (file) => (file.webkitRelativePath || "").split("/").slice(0, -1).join("/");
      const candidates = imageFiles.filter((i) => folder(i) === folder(f));
      const peers = looseCharts.filter((c) => folder(c) === folder(f));
      const named = candidates.find((i) => base(i) === base(f));
      const normalChart = /^maidata\.txt$/i.test(f.name);
      const jacket = named || ((peers.length === 1 || normalChart)
        ? candidates.find((i) => i.name === pickJacket(candidates.map((c) => c.name), f.name)) : null);
      entries.push({
        jacket: jacket?.name,
        readJacket: jacket ? () => jacket.arrayBuffer() : null,
        name: f.name,
        text: async () => decode(await f.arrayBuffer()),
        track: audio?.name,
        audio: audio ? () => audio.arrayBuffer() : null,
      });
    }
  }
  await choose(entries, ticket);
}
on("jacketFile", "change", async () => {
  const input = $("jacketFile");
  const file = input.files[0];
  input.value = "";
  if (file) await loadJacket(doc, { readJacket: () => file.arrayBuffer(), jacketName: file.name });
});
on("importChart", "click", () => $("chartFile").click());
on("chartFile", "change", async () => {
  const files = [...$("chartFile").files];
  $("chartFile").value = "";
  if (files.length) await importFiles(files);
});
document.addEventListener("dragover", (e) => {
  if (e.dataTransfer.types.includes("Files")) e.preventDefault();
});
document.addEventListener("drop", (e) => {
  if (e.dataTransfer.files.length) {
    e.preventDefault();
    safe(() => importFiles(e.dataTransfer.files))();
  }
});
on("exportChart", "click", async () => {
  const button = $("exportChart");
  if (button.disabled) return;
  button.disabled = true;
  const ticket = openSeq;
  const text = encodeDoc(doc);
  let stem = (doc.get("title") || "谱面").replace(/[<>:"/\\|?*\x00-\x1f]/g, "_");
  stem = Array.from(stem.trim()).slice(0, 100).join("").replace(/[. ]+$/, "") || "谱面";
  if (/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(stem)) stem = "_" + stem;
  const name = stem + ".zip";
  try {
    let target;
    if (typeof window.showSaveFilePicker === "function") {
      try {
        target = await window.showSaveFilePicker({
          suggestedName: name,
          types: [{ description: "Simai 谱面包", accept: { "application/zip": [".zip"] } }],
        });
      } catch (error) {
        if (error.name === "AbortError") return;
        if (error.name !== "SecurityError") throw error;
      }
    }
    while (ticket === openSeq && (audioPending || jacketPending))
      await Promise.all([audioPending, jacketPending]);
    if (ticket !== openSeq) throw Error("谱面已切换，请重新导出");
    const missing = [!audioRef && "配乐", !jacketRef && "曲绘"].filter(Boolean);
    const response = await fetch("/api/export-package", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text, audioRef, jacketRef }),
    });
    if (!response.ok) {
      const error = await response.json().catch(() => ({}));
      throw Error(error.error || "谱包导出失败，请重新启动应用后再试");
    }
    if (target) {
      await response.body.pipeTo(await target.createWritable());
    } else {
      const link = document.createElement("a");
      link.download = name;
      link.href = URL.createObjectURL(await response.blob());
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), 30000);
    }
    toast("已导出谱包" + (missing.length ? " · 未绑定" + missing.join("和") : ""));
  } finally {
    button.disabled = false;
  }
});
on("help", "click", () =>
  modal(
    "使用说明",
    '<div class="helpText"><p><b>导入与制谱</b>　打开 maidata.txt、.simai 或包含 maidata.txt 的 ZIP / ADX 压缩包，也可直接拖入。选择难度后编辑源码，插入按钮会在光标处写入音符。播放时右侧源码高亮当前行和节奏格。「跟随播放」控制自动滚动，点击或选中源码时继续播放，修改源码时暂停。点击行号可从行首播放。双击现有 {16} 里的数字，或选中数字直接改成 32，按 Enter 即可等时换分拍。只有能完整对齐新网格的段落才会换算。</p><p><b>Simai</b>　<code>(150){4}</code> 设定 BPM 与分拍；<code>1/5</code> 表示同时按下，<code>2h[4:1]</code> 表示长按，<code>1-5[4:1]</code> 表示滑动。逗号推进一格，<code>E</code> 结束谱面。</p><p><b>播放</b>　空格播放或暂停，左右键前后移动 1 秒，Home 回到开头。外圈流速可以按 0.25 一档在 1.00 至 10.00 之间调整，最右为 SONIC。Touch 默认跟随外圈，也可选择独立流速。音符大小可调至 70%–140%。播放速度同时调整谱面和配乐。圆盘右上角「音符音效」可即时开关，旁边的箭头可设置音效音量和各类音符。圆盘旁显示已拿到的达成率，左下角打开「判定分区」可叠加边界，另开「区号」可显示字母与编号。点击「录制」可把整谱或片段保存为带声 MP4，视频沿用当前分区和音效设置。</p><p><b>无理检测</b>　按当前秒数、传感器与双手模型检查。点击结果可定位时间和谱句。静态与动态报告可能同时指向同一配置。</p><p><b>本地保存</b>　编辑会生成独立草稿，可在「我的草稿」恢复。曲库条目可反复打开。所有曲库条目都附本地配乐。导入曲包或手动绑定的音轨随草稿保存，重新打开即可播放。点击「导出谱包」会将所有难度的 maidata.txt、已绑定的配乐和曲绘打成同一个 ZIP；拖回窗口即可打开。</p><p>曲库基于日版 MAGiCAL 截止范围，含历史曲目。谱面为社区转换或抄录文本，逐谱来源见 library/catalog.json。</p></div>',
  ),
);
document.addEventListener("keydown", (e) => {
  if (
    document.querySelector("dialog[open]") ||
    $("studio").hidden ||
    e.ctrlKey ||
    e.altKey ||
    e.metaKey ||
    ["TEXTAREA", "INPUT", "SELECT", "BUTTON"].includes(
      document.activeElement.tagName,
    )
  )
    return;
  if (e.code === "Space") {
    e.preventDefault();
    safe(toggle)();
  }
  if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
    e.preventDefault();
    seek(currentTime() + (e.key === "ArrowRight" ? 1 : -1));
  }
  if (e.key === "Home") {
    e.preventDefault();
    seek(chart.start);
  }
});
window.addEventListener("pagehide", () => {
  if (dirty && projectID)
    navigator.sendBeacon(
      "/api/project",
      new Blob([JSON.stringify(saveData())], { type: "application/json" }),
    );
  navigator.sendBeacon("/api/leave", "");
});
setInterval(() => fetch("/api/ping").catch(() => {}), 15000);
async function start() {
  const ticket = ++openSeq;
  const prefs = await api("/api/settings");
  WorkspaceLayout.restore(prefs.layout);
  if (prefs.flow >= 1 && prefs.flow <= 12) {
    const maximum = prefs.touchFlow === undefined ? 10 : 10.25;
    flow = Math.min(maximum, Math.round(prefs.flow * 4) / 4);
  }
  if (prefs.touchFlow >= 1 && prefs.touchFlow <= 10.25)
    touchFlow = prefs.touchFlow;
  if (prefs.scale >= 0.7 && prefs.scale <= 1.4) noteScale = prefs.scale;
  if (Number.isInteger(prefs.jacketBrightness) && prefs.jacketBrightness >= 0
      && prefs.jacketBrightness <= 100) jacketBrightness = prefs.jacketBrightness;
  showJacketBrightness();
  if (prefs.rate >= 0.25 && prefs.rate <= 2) rate = prefs.rate;
  hitPrefs = { ...HitAudio.defaults, ...prefs.hits };
  showHitPrefs();
  showFlow();
  $("touchFlow").value = touchFlow;
  showSensors = prefs.sensors === true;
  rotateStars = prefs.rotateStars !== false;
  $("metro").checked = prefs.metronome === true;
  showSensorLabels = prefs.sensorLabels === true;
  showHands = prefs.hands === true;
  syncSensorSwitches();
  $("noteSize").value = Math.round(noteScale * 100);
  $("rate").value = rate;
  const resp = await fetch("/ui/demo.txt");
  requestAnimationFrame(frame);
  await openDoc(await resp.text(), 5, null, "原创示例", 2.12, {
    ref: { kind: "demo" },
    ticket,
  });
}
safe(start)();
