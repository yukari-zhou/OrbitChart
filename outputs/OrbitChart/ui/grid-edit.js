"use strict";

// Convert cumulative elapsed grid cells exactly. Only rests can disappear
// between two representable instants; every note and timing command is anchored.
function rescaleSimaiGrid(source, start, oldToken, value) {
  const decimal = /^(?:\d+(?:\.\d*)?|\.\d+)$/;
  const previous = oldToken.slice(1, -1);
  if (!decimal.test(value) || !Number.isFinite(+value) || +value <= 0)
    throw Error("请输入大于零的分拍数字");
  const digits = Math.max(
    (previous.split(".")[1] || "").length,
    (value.split(".")[1] || "").length,
  );
  const units = (s) => {
    const [i, f = ""] = s.split(".");
    return BigInt(i + f.padEnd(digits, "0"));
  };
  const from = units(previous),
    to = units(value);
  const scan =
    /\|\|[^\n]*|\s+|,+|\{[^}\n]*\}|\([^)\n]*\)|<HS?\*?[-+.\d]+>|\/|\x60|[^,{}\s/|\x60()]+|./gi;
  const begin = start + oldToken.length;
  scan.lastIndex = begin;
  let oldCells = 0n,
    emitted = 0n,
    end = begin,
    size = source.length + value.length - previous.length;
  const parts = ["{" + value + "}"];
  let match;
  while ((match = scan.exec(source))) {
    const word = match[0];
    if (word[0] === "{" || word === "E") break;
    let output = word;
    if (word[0] === ",") {
      oldCells += BigInt(word.length);
      const total = (oldCells * to) / from;
      const extra = Number(total - emitted);
      size += extra - word.length;
      if (size > 1200000 || !Number.isFinite(extra))
        throw Error("换算后超出编辑器的谱面长度上限");
      output = ",".repeat(extra);
      emitted = total;
    } else if (
      !/^\s/.test(word) &&
      !word.startsWith("||") &&
      (oldCells * to) % from !== 0n
    ) {
      throw Error(
        "第 " +
          source.slice(0, match.index).split("\n").length +
          " 行有落点无法对齐 {" +
          value +
          "}",
      );
    }
    parts.push(output);
    end = scan.lastIndex;
  }
  if ((oldCells * to) % from !== 0n)
    throw Error("本段结束位置无法对齐 {" + value + "}");
  return { end, text: parts.join("") };
}

(() => {
  const source = $("source"),
    form = $("gridEdit"),
    field = $("gridValue"),
    hint = $("gridHint");
  let active = null,
    applying = false;
  function tokenAtSelection() {
    const s = source.value,
      a = source.selectionStart,
      b = source.selectionEnd;
    const begin = s.lastIndexOf("{", a);
    if (begin < 0 || s.lastIndexOf("||", begin) > s.lastIndexOf("\n", begin))
      return null;
    const directive = /\{(?:\d+(?:\.\d*)?|\.\d+)\}/y;
    directive.lastIndex = begin;
    const m = directive.exec(s);
    if (!m) return null;
    const old = Number(m[0].slice(1, -1));
    if (!Number.isFinite(old) || old <= 0) return null;
    const end = begin + m[0].length;
    if (!(a >= begin + 1 && b <= end - 1) && !(a === begin && b === end))
      return null;
    // A comment or chart-end token cannot introduce a live grid section.
    if (
      /(?:^|[,/\s\x60)}])E(?=$|[,/\s\x60({])/m.test(
        s.slice(0, begin).replace(/\|\|[^\n]*/g, ""),
      )
    )
      return null;
    return { start: begin, token: m[0], source: s, project: projectID, diff };
  }
  function beginEdit(grid, value, caret) {
    pause();
    active = grid;
    form.hidden = false;
    field.value = value;
    hint.textContent = "Enter 应用 · Esc 取消";
    field.focus();
    if (caret == null) field.select();
    else field.setSelectionRange(caret, caret);
  }
  function closeEdit(focus) {
    active = null;
    form.hidden = true;
    if (focus) source.focus({ preventScroll: true });
  }
  function commit(keepOnError) {
    if (!active) return;
    const grid = active;
    if (
      source.value !== grid.source ||
      projectID !== grid.project ||
      diff !== grid.diff
    ) {
      closeEdit(false);
      return;
    }
    const value = field.value.trim();
    let result;
    try {
      result = rescaleSimaiGrid(grid.source, grid.start, grid.token, value);
    } catch (e) {
      if (keepOnError) {
        hint.textContent = e.message;
        field.focus();
      } else {
        closeEdit(false);
        toast(e.message);
      }
      return;
    }
    const scroll = [source.scrollLeft, source.scrollTop];
    closeEdit(true);
    if (result.text !== grid.source.slice(grid.start, result.end)) {
      source.setSelectionRange(grid.start, result.end);
      applying = true;
      try {
        if (!document.execCommand("insertText", false, result.text)) {
          source.setSelectionRange(
            grid.start + 1,
            grid.start + grid.token.length - 1,
          );
          toast("编辑器未能写入分拍");
          return;
        }
      } finally {
        applying = false;
      }
    }
    source.setSelectionRange(grid.start + 1, grid.start + 1 + value.length);
    [source.scrollLeft, source.scrollTop] = scroll;
    sourceSync();
  }
  source.addEventListener("dblclick", () => {
    const grid = tokenAtSelection();
    if (grid) beginEdit(grid, grid.token.slice(1, -1), null);
  });
  source.addEventListener("beforeinput", (ev) => {
    if (applying || !ev.cancelable || ev.isComposing) return;
    if (
      ![
        "insertText",
        "insertFromPaste",
        "deleteContentBackward",
        "deleteContentForward",
        "deleteByCut",
      ].includes(ev.inputType)
    )
      return;
    const grid = tokenAtSelection();
    if (!grid) return;
    const old = grid.token.slice(1, -1);
    let a = Math.max(0, source.selectionStart - grid.start - 1);
    let b = Math.min(old.length, source.selectionEnd - grid.start - 1);
    let typed = ev.data ?? ev.dataTransfer?.getData("text/plain") ?? "";
    if (ev.inputType.startsWith("insert")) {
      typed = typed.trim();
      const wrapped = /^\{([\d.]+)\}$/.exec(typed);
      if (wrapped && a === 0 && b === old.length) typed = wrapped[1];
      if (!/^[\d.]+$/.test(typed)) return;
    } else if (a === b) {
      if (ev.inputType === "deleteContentBackward") a--;
      else b++;
      if (a < 0 || b > old.length) return;
    } else if (source.selectionStart === grid.start) {
      return; // Deleting a complete directive is an ordinary source edit.
    }
    ev.preventDefault();
    beginEdit(grid, old.slice(0, a) + typed + old.slice(b), a + typed.length);
    if (ev.inputType === "insertFromPaste") commit(true);
  });
  form.addEventListener("submit", (ev) => {
    ev.preventDefault();
    commit(true);
  });
  field.addEventListener("keydown", (ev) => {
    if (ev.key === "Escape") {
      ev.preventDefault();
      closeEdit(true);
    }
    if (ev.key === "Tab") {
      ev.preventDefault();
      commit(true);
    }
  });
  source.addEventListener("pointerdown", () => {
    if (active) commit(false);
  });
  document.addEventListener(
    "click",
    (ev) => {
      if (active && !form.contains(ev.target)) commit(false);
    },
    true,
  );
  window.addEventListener("pagehide", () => {
    if (active) commit(false);
  });
})();
