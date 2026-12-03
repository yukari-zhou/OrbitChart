"use strict";
const WorkspaceLayout = (() => {
  const grid = document.getElementById("workspace");
  const preview = grid.querySelector(".preview");
  const grips = grid.querySelectorAll(".panelGrip");
  let wing = 260, upper = 0;

  function limits(vertical) {
    return vertical
      ? [Math.min(320, Math.max(190, Math.ceil(230000 / Math.max(1, grid.clientWidth)))), 320]
      : [380, Math.max(380, Math.min(1000, window.innerHeight - 150))];
  }
  function sync() {
    for (const grip of grips) {
      const vertical = grip.id !== "heightGrip";
      const [min, max] = limits(vertical);
      const value = vertical ? Math.max(min, wing) : preview.offsetHeight;
      grip.setAttribute("aria-valuemin", String(min));
      grip.setAttribute("aria-valuemax", String(max));
      grip.setAttribute("aria-valuenow", String(Math.min(max,Math.max(min,value))));
      grip.setAttribute("aria-valuetext", vertical ? (value / 10) + "%" : value + " 像素");
    }
  }
  function apply() {
    grid.style.setProperty("--wing", (wing / 10) + "%");
    if (upper) grid.style.setProperty("--upper", upper + "px");
    else grid.style.removeProperty("--upper");
    sync();
  }
  function adjust(vertical, value) {
    const [min, max] = limits(vertical);
    const bounded = Math.min(max, Math.max(min, Math.round(value)));
    if (vertical) wing = bounded;
    else upper = bounded;
    apply();
  }
  for (const grip of grips) {
    const vertical = grip.id !== "heightGrip", direction = grip.id === "editorGrip" ? -1 : 1;
    let drag = null;
    function reset() {
      if (vertical) wing = 260;
      else upper = 0;
      apply();
      saveSettings();
    }
    grip.addEventListener("dblclick", reset);
    grip.addEventListener("pointerdown", e => {
      if (e.button !== 0 || drag) return;
      grip.focus({preventScroll:true});
      drag = {id:e.pointerId, x:e.clientX, y:e.clientY, height:preview.offsetHeight,
        width:document.getElementById("scoreInspector").offsetWidth};
      grip.setPointerCapture(e.pointerId);
      grip.classList.add("dragging");
      e.preventDefault();
    });
    grip.addEventListener("pointermove", e => {
      if (drag?.id !== e.pointerId) return;
      adjust(vertical, vertical ? (drag.width + direction*(e.clientX-drag.x))*1000/grid.clientWidth
        : drag.height + e.clientY-drag.y);
    });
    grip.addEventListener("lostpointercapture", () => {
      if (!drag) return;
      drag = null;
      grip.classList.remove("dragging");
      saveSettings();
    });
    grip.addEventListener("keydown", e => {
      const keys = vertical ? ["ArrowLeft","ArrowRight"] : ["ArrowUp","ArrowDown"];
      if (e.key !== "Home" && !keys.includes(e.key)) return;
      e.preventDefault();
      e.stopPropagation();
      if (e.key === "Home") return reset();
      const sign = e.key === keys[1] ? 1 : -1;
      adjust(vertical, vertical ? Math.max(wing,limits(true)[0]) + direction*sign*5
        : preview.offsetHeight + sign*12);
      saveSettings();
    });
  }
  new ResizeObserver(sync).observe(grid);
  return {
    settings: () => ({wing, upper}),
    restore(value) {
      if (Number.isInteger(value?.wing) && value.wing >= 190 && value.wing <= 320) wing = value.wing;
      if (Number.isInteger(value?.upper) && value.upper >= 380 && value.upper <= 1000) upper = value.upper;
      apply();
    },
  };
})();
