"use strict";
const WorkspaceLayout = (() => {
  const byId = id => document.getElementById(id);
  const grid = byId("workspace"), dock = byId("waveDock"), editorDock = byId("editorDock");
  const preview = byId("previewCard"), editor = byId("editorCard");
  const grips = grid.querySelectorAll(".panelGrip");
  let upper = 0, wave = 1000, previewWidth = 0, txtWidth = 0, legacyWing = 255;
  const clamp = (value, min, max) => Math.max(min, Math.min(max, value));

  function columns() {
    const width = grid.clientWidth;
    const stacked = window.matchMedia("(max-width: 700px)").matches;
    const docked = window.matchMedia("(min-width: 1101px)").matches;
    const dockWidth = docked ? clamp(width * .165, 190, 300) : 0;
    const gap = docked ? 10 : 0;
    const available = width - dockWidth - gap - 12;
    const editorReserve = stacked ? 0 : clamp(width * .18, 210, 320) + 12;
    const max = Math.max(1, available - editorReserve);
    const preferredHeight = clamp(upper || window.innerHeight * .58 + 158, 380, Math.max(380, Math.min(1000,window.innerHeight - 125)));
    const min = Math.min(max, stacked ? 310 : Math.min(500, preferredHeight));
    const initial = stacked ? max : available - width * legacyWing / 1000 - 12;
    const card = clamp(previewWidth || initial, min, max);
    return { min, max, card, dockWidth, gap, stacked };
  }
  function metrics(id) {
    if (id === "previewGrip") {
      const { min, max } = columns();
      return { min, max, now: preview.offsetWidth };
    }
    if (id === "txtGrip") {
      const max = Math.max(1, editorDock.clientWidth - byId(id).offsetWidth);
      return { min: Math.min(160, max), max, now: editor.offsetWidth };
    }
    if (id === "waveGrip") {
      return { min: 0, max: Math.max(1, dock.clientWidth - byId(id).offsetWidth), now: byId("scoreInspector").offsetWidth };
    }
    return { min: 380, max: Math.max(380, Math.min(1000, window.innerHeight - 125)), now: preview.offsetHeight };
  }
  function sync() {
    if (!grid.clientWidth || document.fullscreenElement) return;
    const { card, dockWidth, gap, stacked } = columns();
    grid.style.setProperty("--dock-width", dockWidth + "px");
    grid.style.setProperty("--dock-gap", gap + "px");
    grid.style.setProperty("--preview-width", card + "px");
    if (stacked) grid.style.setProperty("--mobile-card-height", card + "px");
    const txt = metrics("txtGrip");
    editorDock.style.setProperty("--txt-width", clamp(txtWidth || txt.max, txt.min, txt.max) + "px");
    for (const grip of grips) {
      const { min, max, now } = metrics(grip.id);
      grip.setAttribute("aria-valuemin", Math.round(min));
      grip.setAttribute("aria-valuemax", Math.round(max));
      grip.setAttribute("aria-valuenow", Math.round(clamp(now, min, max)));
      grip.setAttribute("aria-valuetext", now === 0 ? "已收起" : now + " 像素");
    }
  }
  function apply() {
    dock.style.setProperty("--wave-share", wave / 1000);
    dock.classList.toggle("folded", wave === 0);
    if (upper) grid.style.setProperty("--upper", upper + "px");
    else grid.style.removeProperty("--upper");
    sync();
  }
  function change(id, requested) {
    const { min, max } = metrics(id);
    const px = Math.round(clamp(requested, min, max));
    if (id === "waveGrip") wave = px < 36 ? 0 : Math.min(1000, Math.round(1000 * px / max));
    else if (id === "previewGrip") previewWidth = px;
    else if (id === "txtGrip") txtWidth = px;
    else upper = px;
    apply();
  }
  function reset(id) {
    if (id === "waveGrip") wave = 1000;
    else if (id === "previewGrip") { previewWidth = 0; legacyWing = 255; }
    else if (id === "txtGrip") txtWidth = 0;
    else upper = 0;
    apply(); saveSettings();
  }
  for (const grip of grips) {
    const id = grip.id, height = id === "heightGrip";
    const direction = id === "waveGrip" ? -1 : 1;
    const coordinate = e => height ? e.clientY : e.clientX;
    let drag = null;
    grip.addEventListener("dblclick", () => reset(id));
    grip.addEventListener("pointerdown", e => {
      if (e.button !== 0 || drag) return;
      e.preventDefault();
      drag = { id: e.pointerId, at: coordinate(e), size: metrics(id).now, moved: false };
      grip.setPointerCapture(e.pointerId);
      grip.classList.add("dragging");
    });
    grip.addEventListener("pointermove", e => {
      if (drag?.id !== e.pointerId) return;
      const delta = coordinate(e) - drag.at;
      if (!drag.moved && Math.abs(delta) < 2) return;
      drag.moved = true;
      change(id, drag.size + direction * delta);
    });
    grip.addEventListener("pointerup", e => {
      if (drag?.id === e.pointerId && !drag.moved && id === "waveGrip" && !wave) reset(id);
    });
    grip.addEventListener("lostpointercapture", () => {
      if (drag?.moved) saveSettings();
      drag = null; grip.classList.remove("dragging");
    });
    grip.addEventListener("keydown", e => {
      const keys = height ? ["ArrowUp","ArrowDown"] : ["ArrowLeft","ArrowRight"];
      if (e.key !== "Home" && e.key !== "End" && !keys.includes(e.key)) return;
      e.preventDefault(); e.stopPropagation();
      if (e.key === "Home") return reset(id);
      const { now, min } = metrics(id);
      const step = id === "waveGrip" && now === 0 ? 48 : 12;
      change(id, e.key === "End" ? min : now + direction * (e.key === keys[1] ? step : -step));
      saveSettings();
    });
  }
  const resize = new ResizeObserver(sync);
  resize.observe(grid); resize.observe(preview); resize.observe(editorDock); resize.observe(dock);
  document.addEventListener("fullscreenchange", sync);
  return {
    settings: () => ({ wing: legacyWing, upper, wave, previewWidth, txtWidth }),
    revealWave() { if (!wave) reset("waveGrip"); },
    restore(value) {
      if (Number.isInteger(value?.wing) && value.wing >= 150 && value.wing <= 500) legacyWing = value.wing;
      if (Number.isInteger(value?.upper) && value.upper >= 380 && value.upper <= 1000) upper = value.upper;
      if (Number.isInteger(value?.wave) && value.wave >= 0 && value.wave <= 1000) wave = value.wave;
      if (Number.isInteger(value?.previewWidth) && value.previewWidth >= 0) previewWidth = value.previewWidth;
      if (Number.isInteger(value?.txtWidth) && value.txtWidth >= 0) txtWidth = value.txtWidth;
      apply();
    },
  };
})();
