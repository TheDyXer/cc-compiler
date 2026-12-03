// The page: editor, breakpoints, watches, call stack, console. It talks to one engine (see engine-gcc.js for the
// contract): the real gcc and gdb where the browser can run them, the small interpreter where it cannot.
import { TermBuffer } from "./term.js";
import { LiteEngine, LITE_LIMITS } from "./engine-lite.js";
import { DEFAULT_FLAGS } from "./engine-gcc.js";
import { EXAMPLES } from "./examples.js";
import { STYLES, sameCode, follow, load as loadFormatter, format } from "./format.js";
import { startDock, TITLES } from "./dock.js";
import { heapState, perLine, checkLost, NO_LOST, bytes } from "./heap.js";
import { models, messages, answer, clip } from "./hint.js";

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const STORE = "cc.v1";
// kept twice: for this tab (two open tabs do not take each other's code at a reload) and for the next new one
const STORES = ["sessionStorage", "localStorage"];
const TABS = "cc.tabs";          // the code of the last few tabs, newest last: "Examples" offers it, so a closed tab's code is not lost
const newId = () => Math.random().toString(36).slice(2);
const isCode = (files) => Array.isArray(files) && files.length > 0 && files.every((f) => f && typeof f.name === "string" && typeof f.text === "string");
const LINE = 21;                 // height of one editor line in px; the CSS has the same number as --lh
const HELLO = '#include <stdio.h>\n\nint main(void)\n{\n    printf("Hello!\\n");\n    return 0;\n}\n';
const FIRST = EXAMPLES[0].files;
const lineStart = (s, line) => { let a = 0; for (let k = 1; k < line; k++) { const n = s.indexOf("\n", a); if (n < 0) break; a = n + 1; } return a; };
const GUT = [44, 200];           // the line-number column: narrowest and widest, px
const countLines = (s) => { let n = 1; for (let i = s.indexOf("\n"); i >= 0; i = s.indexOf("\n", i + 1)) n++; return n; };

// ---------- state ----------
let st = load();                 // what is kept between visits: files, open tab, breakpoints, watches, console height, gcc options
let engine = null;               // the engine, once it has started
let booting = null;              // the promise of it
let built = null;                // the last build: { ok, diags, log }
let active = false;              // a program is running or paused; while it is, the code cannot be edited
let phase = "";                  // "running" | "paused" | "error" (crashed under the debugger), "" when nothing runs
let waiting = false;             // the program sits in an input call (only the interpreter can tell)
let working = false;             // a Build or a start is under way
let stop = null;                 // where the program is paused or crashed: { file, line, crash }
let frames = [];                 // call stack at that moment, innermost first
let frameSel = 0;                // the frame whose variables are shown
let vars = { args: [], locals: [] }, watchVals = [];
let epoch = 0;                   // counts refreshes, so an answer that comes late is dropped
let prevVals = new Map(), curVals = new Map();     // watch values at the previous stop and now, to mark changes
const folded = new Map();        // watch tree: path -> opened by hand?
let marks = new Map();           // file -> Map(line -> "error" | "warning") from the last build
let lines = 1, charW = 8, tabOut = false, shownLine = 0;
// looking back (see keep() and show())
let hist = [];                   // the stops of this run, oldest first, each as it was on screen
let at = -1;                     // the kept stop shown while looking back; -1 = now
let newStop = false;             // the program stopped and that stop is not kept yet
let nowSays = null;              // the status line of now, kept while looking back
let rawLog = "", rawBase = 0;    // what this run wrote to the console, to draw it as it was; rawBase = how much was cut off the front
let stopSays = null;             // the status line of the latest stop, as kept with it
const VIS_MAX = 1000;            // Visualize keeps at most this many steps, then leaves the program paused there
let rec = 0;                     // steps Visualize may still keep; 0 = not recording
let turn = 0;                    // when Visualize last let the page draw (performance.now())
let bpsLater = false;            // breakpoints changed while Visualize recorded: they reach the debugger when it ends

function fresh(files) { return { files: files.map((f) => ({ name: f.name, text: f.text })), id: newId(), cur: 0, bps: [], watches: [], flags: DEFAULT_FLAGS, bottom: Math.round(Math.min(210, Math.max(130, window.innerHeight * 0.27))), gut: 62, layout: null, memo: "now", track: false, task: "" }; }
function load() {
  for (const store of STORES) try {
    const s = JSON.parse(self[store].getItem(STORE));
    if (s && isCode(s.files)) {
      return {
        id: typeof s.id === "string" ? s.id : newId(),
        files: s.files.map((f) => ({ name: f.name, text: f.text })),
        cur: Math.min(Math.max(s.cur | 0, 0), s.files.length - 1),
        bps: (Array.isArray(s.bps) ? s.bps : []).filter((b) => b && typeof b.file === "string" && b.line > 0).map((b) => ({ file: b.file, line: b.line | 0 })),
        watches: (Array.isArray(s.watches) ? s.watches : []).filter((w) => typeof w === "string"),
        flags: typeof s.flags === "string" ? s.flags : DEFAULT_FLAGS,
        bottom: s.bottom > 80 ? s.bottom | 0 : 210,
        gut: s.gut >= GUT[0] && s.gut <= GUT[1] ? s.gut | 0 : 62,
        layout: s.layout && typeof s.layout === "object" ? s.layout : null,      // dock.js checks the rest
        memo: ["", "now", "total"].includes(s.memo) ? s.memo : "now",
        track: s.track === true,
        task: typeof s.task === "string" ? s.task : "",
      };
    }
  } catch (e) { /* nothing stored, or storage is switched off: start with the example */ }
  return fresh(FIRST);
}
// font, format style and the local LLM are kept apart from the project: another open tab that saves its own does not bring the old ones back
const look = { font: "", style: "allman", llm: "http://127.0.0.1:1234", model: "" };
try {
  const o = JSON.parse(localStorage.getItem("cc.options")) || {};
  if (o.font === "vscode") look.font = o.font;
  if (Object.keys(STYLES).includes(o.style)) look.style = o.style;
  for (const k of ["llm", "model"]) if (typeof o[k] === "string") look[k] = o[k];      // hint.js looks at the address before anything is sent
} catch (e) { /* nothing readable stored: the standard ones */ }
function saveLook() { try { localStorage.setItem("cc.options", JSON.stringify(look)); } catch (e) { /* storage full or off: they hold for this visit */ } }
let saveTimer = 0;
function save() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    for (const store of STORES) try { self[store].setItem(STORE, JSON.stringify(st)); } catch (e) { /* storage full or off: the work is just not kept */ }
    keepTabs([...tabs().filter((t) => t.id !== st.id), { id: st.id, files: st.files }].slice(-5));
  }, 250);
}
function tabs() { try { return JSON.parse(localStorage.getItem(TABS)).filter((t) => t && typeof t.id === "string" && isCode(t.files)); } catch (e) { return []; } }
function keepTabs(list) { try { localStorage.setItem(TABS, JSON.stringify(list)); } catch (e) { /* as above */ } }
// A new tab starts with the newest code and its id. While the tab that has this id is open it holds the lock, so the new
// one finds it taken and gets an id of its own. After a reload the old page lets go of it within moments.
function claim() {
  const late = new AbortController();
  setTimeout(() => late.abort(), 1000);
  navigator.locks?.request("cc." + st.id, { signal: late.signal }, () => new Promise(() => {})).catch((e) => { if (e.name === "AbortError") { st.id = newId(); claim(); } });
}
claim();
const file = () => st.files[st.cur];
const live = () => active && (phase === "paused" || phase === "error");

// the status line is read out by screen readers (aria-live): the same text again is not written again
function setState(text, kind) { if ($("state").textContent !== text) $("state").textContent = text; $("state").dataset.kind = kind || "idle"; }

// a yes/no question inside the page (a browser confirm() box would freeze the tab)
function ask(text, yes) {
  return new Promise((resolve) => {
    const d = $("ask");
    $("ask-text").textContent = text;
    $("ask-yes").textContent = yes;
    d.returnValue = "";
    d.onclose = () => resolve(d.returnValue === "yes");
    d.showModal();
  });
}

// ---------- file tabs ----------
function renderTabs() {
  const lock = active ? " disabled" : "";
  $("tabs").innerHTML = st.files.map((f, i) =>
    `<div class="tab${i === st.cur ? " on" : ""}" role="tab" aria-selected="${i === st.cur}" tabindex="0" data-i="${i}" title="Double-click to rename">` +
    `<span class="nm">${esc(f.name)}</span>` +
    (st.files.length > 1 ? `<button class="tx" data-close="${i}" aria-label="Delete ${esc(f.name)}" title="Delete this file"${lock}>×</button>` : "") + "</div>").join("");
  for (const id of ["add", "new-btn", "open-btn", "examples", "format-btn", "opts-btn"]) $(id).disabled = active;
}
function openFile(i) {
  if (i === st.cur) return;
  st.cur = i;
  renderTabs(); loadEditor(); save();
}
function rename(i) {
  if (active) return;
  const tab = $("tabs").querySelector(`.tab[data-i="${i}"] .nm`), old = st.files[i].name;
  if (!tab) return;
  tab.outerHTML = `<input class="rn" value="${esc(old)}" aria-label="File name" spellcheck="false">`;
  const inp = $("tabs").querySelector(".rn");
  let done = false;
  const finish = (keep) => {
    if (done) return;
    done = true;
    const name = inp.value.trim();
    if (keep && name && name !== old) {
      if (!/^[\w.-]+\.(c|h|txt)$/i.test(name) || name.startsWith("-")) setState("A file name ends in .c, .h or .txt and has no spaces: main.c, parking.h", "err");
      else if (st.files.some((f, k) => k !== i && f.name === name)) setState(`There already is a file called ${name}`, "err");
      else {
        st.files[i].name = name;
        for (const b of st.bps) if (b.file === old) b.file = name;
        marks.delete(old);
        setState("Ready");
        save();
      }
    }
    renderTabs(); renderGutter();
  };
  inp.addEventListener("keydown", (e) => { if (e.key === "Enter") finish(true); else if (e.key === "Escape") finish(false); e.stopPropagation(); });
  inp.addEventListener("blur", () => finish(true));
  inp.focus(); inp.select();
}
function addFile(name, text) {
  const at = st.files.findIndex((f) => f.name === name);
  if (at >= 0) st.files[at].text = text; else st.files.push({ name, text });
  return at >= 0 ? at : st.files.length - 1;
}
$("tabs").addEventListener("click", async (e) => {
  const close = e.target.closest("[data-close]"), tab = e.target.closest(".tab[data-i]");
  if (e.target.closest(".rn")) return;
  if (close) {
    const i = +close.dataset.close, name = st.files[i].name;
    if (!(await ask(`Delete ${name}? Its code is gone for good.`, "Delete file"))) return;
    st.files.splice(i, 1);
    st.bps = st.bps.filter((b) => b.file !== name);
    st.cur = Math.min(st.cur > i ? st.cur - 1 : st.cur, st.files.length - 1);
    renderTabs(); loadEditor(); save();
  } else if (tab) openFile(+tab.dataset.i);
});
// the + sits next to the tab list, not in it: a list of tabs holds tabs only (screen readers count them)
$("add").addEventListener("click", () => {
  let n = 1;
  while (st.files.some((f) => f.name === `file${n}.c`)) n++;
  st.cur = addFile(`file${n}.c`, "");
  renderTabs(); loadEditor(); save();
  rename(st.cur);
});
$("tabs").addEventListener("dblclick", (e) => { const tab = e.target.closest(".tab[data-i]"); if (tab && !e.target.closest(".tx")) rename(+tab.dataset.i); });
$("tabs").addEventListener("keydown", (e) => {
  const tab = e.target.closest(".tab[data-i]");
  if (!tab || e.target !== tab) return;
  if (e.key === "Enter" || e.key === " ") { e.preventDefault(); openFile(+tab.dataset.i); }
  else if (e.key === "F2") { e.preventDefault(); rename(+tab.dataset.i); }
});

function replaceProject(files) {
  st = Object.assign(fresh(files), { id: st.id, watches: st.watches, bottom: st.bottom, flags: st.flags, gut: st.gut, layout: st.layout, memo: st.memo, track: st.track });
  built = null; marks = new Map();
  forget(); newTask();
  renderTabs(); loadEditor(); renderBuild(); renderWatches(); save();
  setState("Ready");
}
$("new-btn").addEventListener("click", async () => {
  if (await ask("Start an empty project? The code in all tabs is removed.", "Start empty project")) replaceProject([{ name: "main.c", text: HELLO }]);
});
const others = tabs().filter((t) => t.id !== st.id && JSON.stringify(t.files) !== JSON.stringify(st.files)).reverse().map((t) => (
  { id: "tab:" + t.id, title: `${t.files.map((f) => f.name).join(", ")}, ${t.files.reduce((n, f) => n + countLines(f.text), 0)} lines`, files: t.files }));
const option = (x) => `<option value="${esc(x.id)}">${esc(x.title)}</option>`;
$("examples").innerHTML = '<option value="">Examples…</option>' + EXAMPLES.map(option).join("") + (others.length ? `<optgroup label="Your other tabs">${others.map(option).join("")}</optgroup>` : "");
$("examples").addEventListener("change", async (e) => {
  const x = [...EXAMPLES, ...others].find((y) => y.id === e.target.value);
  e.target.value = "";
  if (!x || !(await ask(`Load ${others.includes(x) ? "the code of your other tab" : "the example"} "${x.title}"? The code in all tabs is replaced.`, others.includes(x) ? "Load code" : "Load example"))) return;
  if (others.includes(x)) keepTabs(tabs().filter((t) => "tab:" + t.id !== x.id));          // it is this tab's now
  replaceProject(x.files);
});
$("open-btn").addEventListener("click", () => $("open-in").click());
$("open-in").addEventListener("change", async (e) => {
  let last = -1;
  for (const f of e.target.files) {
    const name = f.name.replace(/[^\w.-]/g, "_").replace(/^-/, "_");       // a name the tab bar and the compiler both take
    last = addFile(name, (await f.text()).replace(/\r\n?/g, "\n"));
  }
  e.target.value = "";
  if (last < 0) return;
  forget();                // a file may have replaced the code of a tab
  st.cur = last;
  renderTabs(); loadEditor(); save();
});
$("save-btn").addEventListener("click", () => {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([file().text], { type: "text/plain" }));
  a.download = file().name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
});

// ---------- editor ----------
const HL = /(\/\/[^\n]*|\/\*[\s\S]*?(?:\*\/|(?![\s\S])))|("(?:[^"\\\n]|\\.)*"?|'(?:[^'\\\n]|\\.)*'?)|(^[ \t]*#[ \t]*[a-z]+)|\b(?:(void|char|short|int|long|float|double|signed|unsigned|const|static|extern|struct|union|enum|typedef|bool|size_t|FILE)|(if|else|for|while|do|switch|case|default|break|continue|return|sizeof|goto))\b|((?:\b0[xX][0-9a-fA-F]+|\b\d+\.?\d*(?:[eE][+-]?\d+)?|\.\d+)[uUlLfF]*)/gm;
function highlight(text) {
  let out = "", last = 0, m;
  HL.lastIndex = 0;
  while ((m = HL.exec(text))) {
    out += esc(text.slice(last, m.index)) + `<i class="${m[1] ? "c" : m[2] ? "s" : m[3] ? "p" : m[4] ? "t" : m[5] ? "k" : "n"}">${esc(m[0])}</i>`;
    last = m.index + m[0].length;
  }
  return out + esc(text.slice(last));
}
function loadEditor() {
  $("src").value = file().text;
  lines = countLines(file().text);
  paint();
  $("ed").scrollTop = 0; $("ed").scrollLeft = 0;
}
function paint() {
  $("hl").innerHTML = highlight(file().text) + "\n";
  renderMemo();
  renderGutter();
  placeMark();
}
function renderGutter() {
  const box = $("lines"), name = file().name, mk = marks.get(name);
  const bps = new Set(st.bps.filter((b) => b.file === name).map((b) => b.line));
  let html = "";
  for (let i = 1; i <= lines; i++) html += `<div class="ln${bps.has(i) ? " bp" : ""}${mk && mk.has(i) ? " " + mk.get(i) : ""}" data-l="${i}">${i}</div>`;
  box.innerHTML = html;
  $("clear-bp").disabled = !st.bps.length;
}
// the yellow arrow (or the red one after a crash, or the blue one for a caller picked in the call stack)
function placeMark() {
  let at = null, kind = "pc";
  if (stop) {
    if (frameSel > 0 && frames[frameSel]) { at = frames[frameSel]; kind = "frame"; }
    else { at = stop; kind = stop.crash ? "crash" : "pc"; }
  }
  const show = !!at && at.file === file().name && at.line > 0, near = show && shownLine && Math.abs(at.line - shownLine) <= 3;
  for (const el of [$("mark"), $("pc")]) {
    el.style.display = show ? "" : "none";
    el.style.transition = near ? "" : "none";      // slide to a neighbouring line, jump anywhere else (a long slide looks like a wrong line)
    if (show) { el.style.transform = `translateY(${(at.line - 1) * LINE}px)`; el.dataset.kind = kind; }
  }
  shownLine = show ? at.line : 0;
}
function reveal(line) {
  const ed = $("ed"), y = (line - 1) * LINE;
  if (y < ed.scrollTop + LINE || y > ed.scrollTop + ed.clientHeight - 4 * LINE) ed.scrollTop = Math.max(0, y - ed.clientHeight / 2);
}
function goTo(name, line, select) {
  const i = st.files.findIndex((f) => f.name === name);
  if (i < 0 || !(line > 0)) return;
  dock?.show("editor");
  if (i !== st.cur) { st.cur = i; renderTabs(); loadEditor(); }
  reveal(line);
  placeMark();
  if (select) {            // show the line of a build message by selecting it
    const ta = $("src"), text = ta.value, a = lineStart(text, line), b = text.indexOf("\n", a);
    ta.focus({ preventScroll: true });
    ta.setSelectionRange(a, b < 0 ? text.length : b);
  }
}
// keeps the caret in view: the textarea is as big as the code, so it is the box around it that scrolls
function followCaret() {
  const ta = $("src"), ed = $("ed"), before = ta.value.slice(0, ta.selectionStart), gw = $("gut").offsetWidth;
  const y = (countLines(before) - 1) * LINE, x = gw + 12 + (before.length - before.lastIndexOf("\n") - 1) * charW;
  if (y < ed.scrollTop) ed.scrollTop = y;
  else if (y + 3 * LINE > ed.scrollTop + ed.clientHeight) ed.scrollTop = y + 3 * LINE - ed.clientHeight;
  if (x - 3 * charW < ed.scrollLeft + gw) ed.scrollLeft = Math.max(0, x - gw - 6 * charW);
  else if (x + 3 * charW > ed.scrollLeft + ed.clientWidth) ed.scrollLeft = x + 6 * charW - ed.clientWidth;
}
$("src").addEventListener("input", (e) => {
  forget();                // the kept stops belong to the code as it was
  const ta = $("src"), f = file(), n = countLines(ta.value), delta = n - lines;
  let to = null;           // breakpoints move along with their code
  if ((formatting || /^history/.test(e.inputType)) && sameCode(f.text, ta.value)) to = (line) => countLines(ta.value.slice(0, follow(f.text, ta.value, lineStart(f.text, line))));
  else if (delta) {        // lines were added or removed at the caret: the ones below move
    const caret = countLines(ta.value.slice(0, ta.selectionStart));
    to = (line) => line > (delta > 0 ? caret - delta : caret) ? Math.max(line + delta, caret) : line;
  }
  if (to) {
    const seen = new Set();
    for (const b of st.bps) if (b.file === f.name) b.line = to(b.line);
    st.bps = st.bps.filter((b) => { const k = b.file + ":" + b.line; if (seen.has(k)) return false; seen.add(k); return true; });
  }
  f.text = ta.value; lines = n;
  marks.delete(f.name);    // the build messages no longer match this text
  paint(); save(); followCaret();
});
function typeText(t) {
  const ta = $("src");
  if (document.execCommand && document.execCommand("insertText", false, t)) return;      // keeps Ctrl+Z working
  ta.setRangeText(t, ta.selectionStart, ta.selectionEnd, "end");
  ta.dispatchEvent(new Event("input"));
}
$("src").addEventListener("keydown", (e) => {
  const ta = $("src");
  if (e.key === "Escape") { tabOut = true; return; }       // Esc, then Tab: leave the editor with the keyboard
  if (e.ctrlKey || e.altKey || e.metaKey || ta.readOnly) return;
  if (e.key === "Tab" && !e.shiftKey && !tabOut) { e.preventDefault(); typeText("    "); }
  else if (e.key === "Enter") {
    const before = ta.value.slice(0, ta.selectionStart), cur = before.slice(before.lastIndexOf("\n") + 1);
    e.preventDefault();
    typeText("\n" + /^[ \t]*/.exec(cur)[0] + (/\{\s*$/.test(cur) ? "    " : ""));
  }
  tabOut = false;
});
let formatting = false;          // the change the editor reports is retype()'s
// the whole text anew, as if typed, so one undo brings the old one back
function retype(to) {
  const ta = $("src"), from = ta.value;
  let same = 0;            // the end both texts share is left alone: Chrome's redo loses a line when the replaced text ends in a newline
  while (same < Math.min(from.length, to.length) - 1 && from[from.length - 1 - same] === to[to.length - 1 - same]) same++;
  formatting = true;
  ta.focus({ preventScroll: true });
  ta.setSelectionRange(0, from.length - same);
  typeText(to.slice(0, to.length - same));
  formatting = false;
}
async function formatFile() {
  const f = file(), ta = $("src"), from = ta.value;
  if (active || working) return;
  if (!/\.[ch]$/i.test(f.name)) { setState("Format is for .c and .h files", "err"); return; }
  let clang, to;
  setState("Loading the formatter", "wait");
  try { clang = await loadFormatter(); } catch (e) { setState(`The formatter could not be loaded: ${e.message}`, "err"); return; }
  if (active || working) return;          // the download may take a while: a program was started,
  if (file() !== f || ta.value !== from) { setState("Ready"); return; }          // or the user went on to something else
  try { to = format(clang, from, look.style); } catch (e) { setState(`Not formatted: ${e.message}`, "err"); return; }
  if (to === from) { setState(`${f.name} is already formatted`); return; }
  const caret = follow(from, to, ta.selectionStart), top = $("ed").scrollTop;
  retype(to);
  ta.setSelectionRange(caret, caret);
  $("ed").scrollTop = top; $("ed").scrollLeft = 0;
  followCaret();
  setState(`${f.name} formatted. Ctrl+Z undoes it`);
}
$("format-btn").addEventListener("click", formatFile);
$("src").addEventListener("keyup", (e) => { if (/^(Arrow|Page|Home|End)/.test(e.key)) followCaret(); });
// gdb stops a running program to place a breakpoint and then lets it run on, which would skip what Visualize keeps
function pushBreakpoints() {
  if (!active || !engine) return;
  if (rec) { bpsLater = true; return; }
  engine.setBreakpoints(st.bps).catch(fail);
}
$("clear-bp").addEventListener("click", () => { st.bps = []; pushBreakpoints(); renderGutter(); save(); });
$("gut").addEventListener("click", (e) => { const row = e.target.closest(".ln"); if (row) toggleBp(+row.dataset.l); });
function toggleBp(line) {
  const name = file().name, i = st.bps.findIndex((b) => b.file === name && b.line === line);
  if (i >= 0) st.bps.splice(i, 1); else st.bps.push({ file: name, line });
  pushBreakpoints();
  renderGutter(); save();
}

// ---------- the engine ----------
// A program can print far faster than a page can draw. What it prints is collected and drawn at most 30 times a
// second; of a flood only the end is kept, since the console shows no more than that anyway.
let outBuf = "", outTimer = 0;
function output(text) {
  outBuf += text;
  if (outBuf.length > 400000) outBuf = outBuf.slice(-300000);
  if (!outTimer) outTimer = setTimeout(flushOutput, 33);
}
function flushOutput() {
  clearTimeout(outTimer);
  outTimer = 0;
  if (!outBuf) return;
  const text = outBuf;
  outBuf = "";
  toTerm(text);
}
// the only way into the console: what is written is also logged, so a past moment can be drawn again
function toTerm(text) {
  rawLog += text;
  if (rawLog.length > 2000000) { const cut = rawLog.length - 1500000; rawLog = rawLog.slice(cut); rawBase += cut; }
  term.write(text);
}
const handlers = {
  output,
  clear: () => { outBuf = ""; rawLog += "\x1bc"; term.clear(); },
  state: (s) => onState(s),
  lost: (why) => {
    engine = null;
    if (active) endSession("Stopped");
    notice(`The compiler stopped: ${why}. Your code is safe in this page.`, "reload");
    chip("Compiler stopped", "lite");
    setState("The compiler stopped. Reload the page to start it again", "err");
  },
};
function chip(text, kind) { $("engine").textContent = text; $("engine").dataset.kind = kind; }
// a message bar under the header; `action` is "reload", "lite" (switch to the small interpreter) or nothing
function notice(text, action) {
  $("notice-text").textContent = text;
  $("notice-do").hidden = !action;
  $("notice-do").textContent = action === "lite" ? "Use the Lite interpreter now" : "Reload the page";
  $("notice-do").dataset.do = action || "";
  $("notice").hidden = false;
}
$("notice-x").addEventListener("click", () => { $("notice").hidden = true; });
$("notice-do").addEventListener("click", (e) => { if (e.target.dataset.do === "lite") location.search = "?engine=lite"; else location.reload(); });
const loadScript = (src) => new Promise((ok, bad) => { const s = document.createElement("script"); s.src = src; s.onload = ok; s.onerror = () => bad(new Error(`could not load ${src}`)); document.head.append(s); });

// The service worker keeps what is downloaded (sw.js). On a first visit we give it a moment to take over before
// the big download starts, so that visit's megabytes are already kept. No worker (private window, old browser):
// the page works the same, it just downloads again next time.
async function keepDownloads() {
  if (!("serviceWorker" in navigator)) return;
  try {
    await navigator.serviceWorker.register("/sw.js");
    if (!navigator.serviceWorker.controller) {
      await Promise.race([new Promise((ok) => navigator.serviceWorker.addEventListener("controllerchange", ok, { once: true })), new Promise((ok) => setTimeout(ok, 3000))]);
    }
  } catch (e) { console.warn("no service worker: downloads are not kept between visits", e); }
}

function boot() {
  const lite = new URLSearchParams(location.search).get("engine") === "lite";
  booting = (async () => {
    await keepDownloads();
    if (!lite) {
      // a first visit downloads about 25 MB; on a slow line that takes a while, and there is a quicker way to start
      const slow = setTimeout(() => notice("The compiler is still downloading (about 25 MB on a first visit). You can wait, or start right away with the small built-in interpreter.", "lite"), 40000);
      try {
        chip("Starting the compiler…", "boot");
        const { startGcc } = await import("./vm.js");
        const e = await startGcc(handlers, (stage) => chip(stage + "…", "boot"));
        chip(`GCC ${e.version[0]} · GDB ${e.version[1]}`, "gcc");
        if ($("notice-do").dataset.do === "lite") $("notice").hidden = true;      // it arrived after all
        return e;
      } catch (err) {
        console.error(err);
        notice(`The full compiler could not start: ${err.message}. This page now uses its small built-in C interpreter, which runs school-size programs but does not know ${LITE_LIMITS}.`, err.unsupported ? "" : "reload");
      } finally { clearTimeout(slow); }
    }
    await loadScript(new URL("./cc-lite.js", import.meta.url).href);
    chip("Lite interpreter", "lite");
    count(lite ? "Lite engine (asked for)" : "Lite engine (fallback)");
    return new LiteEngine(self.CC, handlers);
  })();
  booting.then((e) => {
    engine = e;
    document.body.dataset.engine = e.name;
    refresh();
  }, (err) => { console.error(err); chip("No compiler", "lite"); setState(`Nothing can run the code here: ${err.message}`, "err"); });
}
async function getEngine() {
  if (!engine) {
    setState("Starting the compiler. The first visit downloads about 25 MB, later ones start at once", "wait");
    await booting;
    if (!engine) setState("The compiler stopped. Reload the page to start it again", "err");       // it started, and was lost since
  }
  return engine;
}
// something went wrong between the page and the engine: say it, and leave the page usable
function fail(e) {
  console.error(e);
  if (active) endSession("Stopped");
  setState(`That did not work: ${e && e.message ? e.message : e}`, "err");
}

// ---------- build ----------
async function compile() {
  built = await engine.build(st.files, st.flags, st.track);
  marks = new Map();
  for (const d of built.diags) {
    if (d.sev === "note" || !d.file || !(d.line > 0)) continue;
    if (!marks.has(d.file)) marks.set(d.file, new Map());
    if (marks.get(d.file).get(d.line) !== "error") marks.get(d.file).set(d.line, d.sev);
  }
  renderBuild(); renderGutter();
  checkUnset();
}
async function build() {
  if (active) endSession("Stopped");
  if (!(await getEngine())) return false;
  setState("Building…", "run");
  await compile();
  const errors = built.diags.filter((d) => d.sev === "error"), w = built.diags.filter((d) => d.sev === "warning").length;
  if (!built.ok) {
    const first = errors.find((d) => d.file && d.line > 0) || errors[0];
    const n = Math.max(errors.length, 1);
    setState(`Build failed: ${n} error${n === 1 ? "" : "s"}.` + (first && first.file && first.line > 0 ? ` The first one is in ${first.file}, line ${first.line}` : first ? ` ${first.msg}` : ""), "err");
    showBottom("build");
    if (first && first.file) goTo(first.file, first.line, true);
  } else setState(w ? `Build finished with ${w} warning${w === 1 ? "" : "s"}` : "Build finished: no errors");
  return built.ok;
}
function renderBuild() {
  const ds = built ? built.diags : [], e = ds.filter((d) => d.sev === "error").length, w = ds.filter((d) => d.sev === "warning").length;
  $("build").innerHTML = ds.map((d, i) =>
    `<button class="msg ${esc(d.sev)}" data-d="${i}"${d.file && d.line > 0 ? "" : " disabled"}><span class="where">${d.file ? esc(d.file) + (d.line > 0 ? ":" + d.line : "") : ""}</span><span class="sev">${esc(d.sev)}</span><span class="what">${esc(d.msg)}</span></button>`).join("") +
    `<p class="sum">${built ? `=== Build ${built.ok ? "finished" : "failed"}: ${e} error(s), ${w} warning(s) ===` : "Nothing built yet. Press Build, Run or Debug."}</p>` +
    (built && built.log ? `<details class="log"><summary>The compiler's own output</summary><pre>${esc(built.log)}</pre></details>` : "");
  $("tab-build").textContent = "Build messages" + (e + w ? ` (${e + w})` : "");
  dock?.title("build", $("tab-build").textContent);
}
$("build").addEventListener("click", (e) => {
  const m = e.target.closest("[data-d]");
  if (m && built) { const d = built.diags[+m.dataset.d]; goTo(d.file, d.line, true); }
});
// the console and the build messages share the bottom: tabs of their own, or windows of their own (dock.js)
let bottomOn = "console";
function showBottom(which) {
  bottomOn = which;
  for (const id of ["console", "build", "res", "hints"]) {
    $(id).hidden = !dock && id !== which;
    $("tab-" + id).setAttribute("aria-selected", String(id === which));
  }
  dock?.open(which);
}
$("tab-console").addEventListener("click", () => showBottom("console"));
$("tab-build").addEventListener("click", () => showBottom("build"));
$("tab-res").addEventListener("click", () => showBottom("res"));
$("tab-hints").addEventListener("click", () => showBottom("hints"));

// ---------- console ----------
// finished lines live in one text node, the line the cursor is on in another: only that one is rewritten
const doneNode = document.createTextNode(""), lineNode = document.createTextNode("");
$("out").append(doneNode, lineNode);
const term = new TermBuffer({
  append(text) {
    doneNode.appendData(text);
    if (doneNode.length > 300000) doneNode.deleteData(0, doneNode.length - 200000);      // an endless printf must not eat the memory
  },
  line(text) { lineNode.data = text; $("out").scrollTop = $("out").scrollHeight; },
  clear() { doneNode.data = ""; lineNode.data = ""; },
});
const print = (text) => { flushOutput(); toTerm(text); };      // the page's own lines come after what the program printed so far
function wantInput(on) {
  const inp = $("in");
  if (inp.disabled === !on) return;
  inp.disabled = !on;
  inp.placeholder = on ? "Type here and press Enter" : "No program is running";
}
$("in-form").addEventListener("submit", (e) => {
  e.preventDefault();
  if (phase !== "running" || !engine) return;
  const v = $("in").value;
  $("in").value = "";
  engine.input(v + "\n");
});
$("in").addEventListener("keydown", (e) => {
  if (!e.ctrlKey || phase !== "running" || !engine) return;
  if (e.key === "z" || e.key === "d") { e.preventDefault(); engine.eof(); }       // Ctrl+Z (Windows) or Ctrl+D ends the input, as in a real console
  else if (e.key === "c" && e.target.selectionStart === e.target.selectionEnd) { e.preventDefault(); engine.pause(); }      // Ctrl+C with nothing to copy
});

// ---------- running and debugging ----------
async function start(mode) {
  forget();
  if (!(await build())) return;
  outBuf = ""; rawLog = ""; rawBase = 0;
  term.clear();
  showBottom("console");
  prevVals = new Map(); curVals = new Map();
  active = true; phase = "running"; waiting = false; stop = null;
  dropHeap();              // a log that comes late for the run before is not this one's
  rec = mode === "visual" ? VIS_MAX : 0;
  if (mode === "continue" && !st.bps.length) print("(No breakpoints are set, so the program runs to the end. Click a line number to set one.)\n");
  refresh();
  // the engine says "running" itself once the program is; the first Debug of a visit first fetches gdb (a few seconds)
  setState(mode === "run" ? "Starting the program…" : "Starting the debugger…", "run");
  if (mode === "run") $("in").focus({ preventScroll: true });
  else if (dock?.isOpen("watches")) dock.show("watches");      // the hints may be in front of them
  await engine.start(rec ? "step" : mode, st.bps);
}
function endSession(text, kind) {
  toNow();                 // the kept stops stay, to look back at after the end
  if (engine) engine.stop().catch(() => {});
  finalHeap();
  active = false; phase = ""; waiting = false; stop = null; frames = []; frameSel = 0; vars = { args: [], locals: [] }; watchVals = []; rec = 0; newStop = false;
  setState(text, kind);
  refresh();
}
// what the engine reports about the running program
let slowStep = 0;
function onState(s) {
  if (!active) return;               // a late word from a session that was stopped
  clearTimeout(slowStep);
  toNow();
  const hex = (n) => `0x${(n >>> 0).toString(16).toUpperCase()}`;
  switch (s.state) {
    case "running":
      phase = "running"; waiting = !!s.waiting; stop = null;
      setState(waiting ? "The program waits for input: type it in the console below" : "Running…", waiting ? "wait" : "run");
      // gdb cannot tell that the program waits for input. A step of Visualize that takes this long probably does
      if (rec) slowStep = setTimeout(() => { if (rec && document.activeElement !== $("watch-in")) $("in").focus({ preventScroll: true }); }, 400);
      break;
    case "paused":
      phase = "paused"; newStop = true;
      stop = { file: s.file, line: s.line, crash: false };
      frameSel = s.frame || 0;
      prevVals = curVals;
      setState(`Paused in ${s.fn}()` + (s.file ? `, ${s.file} line ${s.line}` : "") + pauseNote(s), "pause");
      break;
    case "exited":
      print(`\nProcess returned ${s.code} (${hex(s.code)})\n`);
      endSession(`Finished: the program returned ${s.code}`);
      return;
    case "error": {
      const where = s.file ? ` (${s.file}, line ${s.line})` : "";
      print(`\nProgram received signal ${s.signal || "?"}${s.msg ? ", " + s.msg : ""}.${where}\n`);
      if (!s.debug) {
        const at = s.file ? { file: s.file, line: s.line } : null;
        endSession(`Crashed${at ? ` in ${at.file}, line ${at.line}` : ""}: ${s.msg || s.signal}. Press Debug to see the line and the variables there.`, "err");
        if (at) goTo(at.file, at.line, true);
        return;
      }
      phase = "error"; newStop = true; rec = 0;
      stop = { file: s.file, line: s.line, crash: true };
      frameSel = s.frame || 0;
      prevVals = curVals;
      setState(`Crashed in ${s.fn}()` + (s.file ? `, ${s.file} line ${s.line}` : "") + `: ${s.msg || s.signal}`, "err");
      break;
    }
  }
  if (stop) stopSays = { text: $("state").textContent, kind: $("state").dataset.kind };
  if (rec && !waiting) setState("Visualize: keeping every step. If the program asks for input, type it below", "run");     // one text for the whole recording; the bar counts the steps
  refresh();
  if (stop) goTo(stop.file, stop.line);
}
// what else is worth knowing at this stop
function pauseNote(s) {
  if (s.note) return `. ${s.note}`;
  if (s.reason === "pause") return " (paused)";
  if (s.reason !== "breakpoint") return s.returned ? `. ${s.returned.fn}() returned ${s.returned.value}` : "";
  return " (breakpoint)";
}
// The site's analytics (Umami, /u/m.js in index.html) counts these clicks by name. Where that script is not loaded
// (a copy of this site, a blocker, offline) there is no window.umami and nothing happens.
function count(name) {
  try { self.umami?.track(name, { engine: engine ? engine.name : "starting" }); } catch { /* never in the way of the page */ }
}
async function act(a) {
  const always = a === "stop" || a === "bp" || a === "pause";      // these make sense while a start is still under way
  if (working && !always) return;
  if (looking() && a !== "bp") {     // the forward keys walk through the kept stops; anything else comes back to now first
    if (a === "next" || a === "step" || a === "out") return move(1);
    toNow();
    if (a === "debug") return;
  }
  const paused = live(), busy = active && phase === "running";
  try {
    switch (a) {
      case "build": working = true; count("Build"); await build(); showBottom("build"); break;
      case "run": working = true; count("Run"); await start("run"); break;
      case "visual": working = true; count("Visualize"); await start("visual"); break;
      case "debug": if (paused) await engine.resume("continue"); else if (!busy) { working = true; count("Debug"); await start("continue"); } break;
      case "next": case "step": if (paused) await engine.resume(a); else if (!busy) { working = true; count("Debug"); await start("step"); } break;
      case "out": if (paused) await engine.resume("out"); break;
      // Pause ends a Visualize run; the engine itself knows whether the step it was sent is still running. Paused
      // between two steps, no new stop will come to say so: the keys and the status line come back here.
      case "pause": {
        const was = rec;
        rec = 0;
        if (was && live()) { setState(stopSays.text, stopSays.kind); refresh(); }
        if ((busy || was) && engine) await engine.pause();
        break;
      }
      case "stop": if (active) { print("\n[stopped]\n"); endSession("Stopped"); } break;
      case "bp": if ($("src") === document.activeElement) toggleBp(countLines($("src").value.slice(0, $("src").selectionStart))); break;
    }
  } catch (e) { fail(e); } finally { if (!always) { working = false; renderHist(); } }      // the bar is off while working
}
function refresh() {
  const busy = active && phase === "running";
  const key = (a) => document.querySelector(`.key[data-act="${a}"]`);
  key("debug").disabled = key("next").disabled = key("step").disabled = busy || rec > 0;
  key("out").disabled = !(active && phase === "paused") || rec > 0;
  key("visual").disabled = rec > 0;
  key("pause").disabled = !(busy || rec > 0) || !engine || engine.name !== "gcc";
  key("stop").disabled = !active;
  $("src").readOnly = active;
  document.body.classList.toggle("locked", active);
  wantInput(busy && !!engine && (engine.name !== "lite" || waiting));
  if (busy && waiting) $("in").focus({ preventScroll: true });
  renderTabs();
  if (!live() && !looking()) { frames = []; vars = { args: [], locals: [] }; watchVals = []; }
  renderWatches(); renderStack(); placeMark(); renderHist();
  if (live() && !looking()) inspect();
  if (bpsLater && !rec && live()) { bpsLater = false; pushBreakpoints(); }
}
// asks the engine for the call stack and the values at this stop; the answer is shown if nothing moved meanwhile
async function inspect() {
  const my = ++epoch, sel = frameSel;
  try {
    // the heap log once per stop: a second check at the same stop would count as the next one
    const [fr, v, ws, hp] = await Promise.all([engine.stack(), engine.vars(sel), Promise.all(st.watches.map((w) => engine.watch(w, sel))), newStop ? engine.heap().catch(() => null) : null]);
    if (my !== epoch || !live() || looking()) return;          // never over a past stop that is on screen
    frames = fr; vars = v; watchVals = ws;
    if (hp) takeHeap(hp);
    renderWatches(); renderStack(); placeMark();
    keep();
  } catch (e) {          // the program moved on under the question: the next stop asks again
    if (my !== epoch || !live()) return;
    console.error(e);
    if (rec) { rec = 0; setState(stopSays.text, stopSays.kind); refresh(); }      // Visualize cannot go on without the values: it ends here
  }
}
$("keys").addEventListener("click", (e) => { const b = e.target.closest("[data-act]"); if (b && !b.disabled) act(b.dataset.act); });
const SHORTCUTS = { F8: "debug", "Shift+F8": "stop", F7: "next", "Shift+F7": "step", "Ctrl+F7": "out", F9: "run", "Ctrl+F9": "build", F5: "bp" };
document.addEventListener("keydown", (e) => {
  if (e.shiftKey && e.altKey && !e.ctrlKey && !e.metaKey && e.code === "KeyF" && !document.querySelector("dialog[open]")) { e.preventDefault(); formatFile(); return; }
  const a = SHORTCUTS[(e.ctrlKey ? "Ctrl+" : "") + (e.shiftKey ? "Shift+" : "") + e.key];
  if (!a || e.altKey || e.metaKey || document.querySelector("dialog[open]")) return;
  e.preventDefault();
  const b = document.querySelector(`.key[data-act="${a}"]`);
  if (!b || !b.disabled) act(a);
});

// ---------- watches ----------
function renderWatches() {
  const on = live() || looking();
  let html = on ? "" : '<p class="hint">The variables show up here when the program is paused. Click a line number to set a breakpoint, then press Debug.</p>';
  curVals = new Map();
  const group = (title, nodes, none) => { html += `<div class="grp"><h3>${title}</h3>${nodes.length ? nodes.map((n) => row(n, title, 0)).join("") : `<p class="none">${none}</p>`}</div>`; };
  if (on) {
    group("Function arguments", vars.args, "This function has none.");
    group("Locals", vars.locals, "No local variables here.");
  }
  group("Watches", st.watches.map((w, i) => Object.assign({}, on && watchVals[i] ? watchVals[i] : { value: "", kids: null, idle: true }, { name: w, rm: i })),
    "Add your own in the box below: a variable, or an expression like t[i] or *p.");
  $("tree").innerHTML = html;
}
function row(n, parent, depth) {
  const path = parent + "/" + n.name, kids = n.kids || null;
  const open = !!kids && (folded.has(path) ? folded.get(path) : kids.length <= 10);
  const value = n.error != null ? n.error : n.value || (kids ? "{" + kids.slice(0, 8).map((k) => (n.st ? k.name + " = " : "") + (k.value || "…")).join(", ") + (kids.length > 8 ? ", …" : "") + "}" : "");
  curVals.set(path, value);
  const changed = !n.idle && n.error == null && prevVals.has(path) && prevVals.get(path) !== value;
  let h = `<div class="row${changed ? " chg" : ""}${n.error != null ? " bad" : ""}" style="--d:${depth}">` +
    (kids ? `<button class="tw" data-fold="${esc(path)}" aria-expanded="${open}" aria-label="${open ? "Hide" : "Show"} the parts of ${esc(n.name)}"></button>` : '<span class="tw"></span>') +
    `<span class="n" title="${esc(n.type || "")}">${esc(n.name)}</span><span class="v"${why(value)}>${esc(open && !n.value ? "" : value)}</span>` +
    (n.rm != null ? `<button class="x" data-rm="${n.rm}" aria-label="Remove the watch ${esc(n.name)}" title="Remove this watch">×</button>` : "") + "</div>";
  if (open) h += kids.map((k) => row(k, path, depth + 1)).join("");
  return h;
}
// a plain-words tooltip for the two messages a watch can show instead of a value
function why(value) {
  const t = /^No symbol/.test(value) ? "This name does not exist in the function that is shown now. It works again when the program is inside its function."
    : /Cannot access memory/.test(value) ? "There is nothing to read here: the index or pointer in this expression is out of range, or holds garbage because it has no value yet." : "";
  return t ? ` title="${t}"` : "";
}
$("tree").addEventListener("click", (e) => {
  const f = e.target.closest("[data-fold]"), x = e.target.closest("[data-rm]");
  if (f) { folded.set(f.dataset.fold, f.getAttribute("aria-expanded") !== "true"); renderWatches(); }
  else if (x) { st.watches.splice(+x.dataset.rm, 1); watchVals.splice(+x.dataset.rm, 1); renderWatches(); save(); }
});
$("watch-form").addEventListener("submit", (e) => {
  e.preventDefault();
  const v = $("watch-in").value.trim();
  if (!v) return;
  if (!st.watches.includes(v)) st.watches.push(v);
  $("watch-in").value = "";
  renderWatches(); save();
  if (live() && !looking()) inspect();
});
function renderStack() {
  $("stack").innerHTML = frames.length
    ? frames.map((f, i) => `<li><button class="fr${i === frameSel ? " on" : ""}" data-fr="${i}" title="Show the variables of this function"><b>${esc(f.fn)}</b>(${esc(f.args)})<span>${f.file ? `${esc(f.file)}, line ${f.line}` : "inside the C library"}</span></button></li>`).join("")
    : '<li class="none">Shows which function called which, while the program is paused.</li>';
}
$("stack").addEventListener("click", (e) => {
  const b = e.target.closest("[data-fr]");
  if (!b || !live() || looking()) return;          // a kept stop has only the shown function's variables
  frameSel = +b.dataset.fr;
  prevVals = new Map();          // another function's variables: nothing "changed"
  renderStack();
  if (frames[frameSel].file) goTo(frames[frameSel].file, frames[frameSel].line);
  inspect();
});

// ---------- resources: what the program got with malloc and gave back (engine.heap(), heap.js) ----------
let heap = null;                 // this run's log from the engine: { events, cut, lost, stack, rss }; null: none yet
let lost = NO_LOST;              // the "no pointer left" checks of this run so far
let heapAt = null;               // the moment on screen: { n: events by then, since, checked, stack }; null: all that is known
let heapRun = 0;                 // counts runs, so a log that comes late for an older one is dropped
let unset = null, unsetFor = "", unsetBusy = false;      // gcc's guesses about values never set, and the code they are for
const resShown = () => $("res").offsetParent !== null;
const codeKey = () => JSON.stringify([st.files, st.flags]);

function dropHeap() { heapRun++; heap = null; lost = NO_LOST; heapAt = null; renderRes(); }
// a new stop: the log as far as the program got, and the check for blocks no pointer reaches
function takeHeap(h) {
  heap = h;
  lost = checkLost(lost, heapState(h.events), h.lost && new Set(h.lost), stop);
  heapAt = { n: h.events.length, since: lost.since, checked: !!h.lost, stack: h.stack };
  renderRes();
}
// the program ended: all of the log (the end may have added to it), the checks so far stay
function finalHeap() {
  const my = heapRun;
  engine?.heap().then((h) => { if (h && my === heapRun && !active) { heap = h; heapAt = null; renderRes(); } }, () => {});
}

const where = (w) => (w && w.file ? `<button class="jump" data-f="${esc(w.file)}" data-l="${w.line}">${esc(w.file)} line ${w.line}</button>` : "outside your code");
function renderRes() {
  renderMemo();
  if (!resShown()) return;       // drawn when it shows (see the observer below)
  if (engine && engine.name === "lite") { $("res-body").innerHTML = `<p class="hint">The memory tools need the real GCC compiler: the Lite interpreter has no malloc.</p>`; return; }
  let h = "";
  if (!heap) h += `<p class="hint">${st.track ? "Run or debug the program." : "Tick Track memory, then run or debug the program."} This tab then shows what it got with malloc (calloc, realloc, strdup…) and gave back with free, line by line.</p>`;
  else {
    const n = heapAt ? heapAt.n : heap.events.length, s = heapState(heap.events, n), all = n === heap.events.length ? s : heapState(heap.events);
    const since = heapAt ? heapAt.since : lost.since, ended = !active && !heapAt;
    const num = (t, v) => `<div><dt>${t}</dt><dd>${v}</dd></div>`, plural = (k, w) => `${k} ${w}${k === 1 ? "" : "s"}`;
    h += `<dl class="nums">${num("In use now", `${bytes(s.now)} in ${plural(s.live.size, "block")}`)}${num("Most at once", bytes(all.peak))}${num("Total", `${bytes(all.total)} in ${plural(all.blocks.length, "call")}`)}` +
      (heapAt && heapAt.stack != null ? num("Stack in use", bytes(heapAt.stack)) : "") + (ended && heap.rss ? num("Whole program, most at once", bytes(heap.rss * 1024)) : "") + "</dl>";
    if (heap.cut) h += `<p class="hint">The program made more than 200,000 of these calls: only the first 200,000 are counted.</p>`;
    if (heapAt && !heapAt.checked && s.live.size) h += `<p class="hint">Not checked here: which blocks no pointer reaches. That is left out above 2,000 blocks in use, and with several threads.</p>`;
    if (!all.blocks.length) h += `<p class="hint">This program got no memory with malloc.</p>`;
    else {
      const nowAt = perLine(s.blocks), rows = [...perLine(all.blocks).values()].sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line);
      h += `<h2>Per line</h2><table class="rt"><thead><tr><th>Line</th><th>Now</th><th>Total</th><th>Calls</th></tr></thead><tbody>` +
        rows.map((r) => `<tr><td>${where(r)}</td><td>${bytes(nowAt.get(r.file + ":" + r.line)?.now || 0)}</td><td>${bytes(r.total)}</td><td>${r.calls}</td></tr>`).join("") + "</tbody></table>";
      // the blocks, the ones to look at first: freed twice, no pointer left, not freed; then what was freed
      const word = (b) => b.twice ? [0, "bad", `freed twice: ${where(b.freed)} and ${where(b.twice)}`]
        : b.freed ? [3, "", `freed, ${where(b.freed)}`]
        : since.has(b.id) ? [1, "bad", "not freed: no pointer left" + (since.get(b.id) ? `, since ${where(since.get(b.id))}` : "")]
        : [2, ended ? "bad" : "", ended ? "not freed" : "in use"];
      const list = s.blocks.map((b) => [b, word(b)]).sort((a, b) => a[1][0] - b[1][0] || a[0].id - b[0].id), MAX = 300;
      h += `<h2>Blocks</h2><table class="rt"><thead><tr><th>Size</th><th>From</th><th>What became of it</th></tr></thead><tbody>` +
        list.slice(0, MAX).map(([b, [, cls, text]]) => `<tr${cls ? ` class="${cls}"` : ""}><td>${bytes(b.size)}</td><td>${where(b)}</td><td>${text}</td></tr>`).join("") + "</tbody></table>" +
        (list.length > MAX ? `<p class="hint">and ${list.length - MAX} more</p>` : "");
    }
  }
  h += `<h2>Values never set <span>gcc thinks so; it can miss some, and be wrong</span></h2>`;
  if (unsetFor !== codeKey()) h += `<p class="hint">Checked after each Build while this tab is open.</p>`;
  else if (unset === "checking") h += `<p class="hint">Checking…</p>`;
  else if (!unset || !unset.length) h += `<p class="hint">gcc found none.</p>`;
  else h += `<ul class="unset">${unset.map((d) => `<li>${where(d)} ${esc(d.msg.replace(/ \[-W[^\]]+\]$/, ""))}</li>`).join("")}</ul>`;
  $("res-body").innerHTML = h;
}
$("res").addEventListener("click", (e) => { const b = e.target.closest("[data-f]"); if (b) goTo(b.dataset.f, +b.dataset.l, true); });
let resWas = false;              // the tab came into view: draw it, and check for values never set
new ResizeObserver(() => { const v = resShown(); if (v && !resWas) { renderRes(); checkUnset(); } resWas = v; }).observe($("res"));

// gcc's extra passes, after a Build while the tab is open (they take a second)
async function checkUnset() {
  if (!engine || !resShown() || unsetBusy || unsetFor === codeKey()) return;
  unsetBusy = true; unsetFor = codeKey(); unset = "checking";
  renderRes();
  try { unset = await engine.unset(st.files, st.flags); } catch (e) { console.error(e); unset = null; unsetFor = ""; }
  unsetBusy = false;
  renderRes();
}

// "now" or "total" at the end of the code lines that got memory
$("memo-at").addEventListener("change", (e) => { st.memo = e.target.value; save(); renderMemo(); });
$("track").addEventListener("change", (e) => { st.track = e.target.checked; save(); renderRes(); });
function renderMemo() {
  const box = $("memo");
  for (const r of document.querySelectorAll('#memo-at input')) r.checked = r.value === st.memo;
  $("track").checked = st.track;
  if (!heap || !st.memo) { box.textContent = ""; return; }
  const name = file().name, lines = file().text.split("\n");
  const rows = perLine(heapState(heap.events, st.memo === "now" && heapAt ? heapAt.n : heap.events.length).blocks);
  let html = "";
  for (const r of rows.values()) {
    if (r.file !== name || (st.memo === "now" && !r.now)) continue;
    const col = [...(lines[r.line - 1] || "")].reduce((c, ch) => (ch === "\t" ? c + 4 - (c % 4) : c + 1), 0);      // tab-size 4, as the editor
    html += `<span style="top:${(r.line - 1) * LINE}px;left:${(col + 3) * charW}px">${st.memo === "now" ? `${bytes(r.now)} in use` : `${bytes(r.total)}, ${r.calls} call${r.calls === 1 ? "" : "s"}`}</span>`;
  }
  box.innerHTML = html;
}

// ---------- hints: a language model on this computer helps to think (hint.js) ----------
let said = [];                   // the questions and hints of this task, as chat messages
let asking = null;               // stops the answer that is coming; null: none is
const hintSay = (text) => { $("hint-say").textContent = text; };
function newTask() { asking?.abort(); asking = null; said = []; $("hint-task").value = st.task; $("hint-log").replaceChildren($("hint-log").firstElementChild); hintSay(""); }
function hintName() { $("hint-name").textContent = look.model || "not connected yet"; }
$("hint-at").value = look.llm;
hintName();
$("hint-task").addEventListener("input", (e) => { st.task = e.target.value; save(); });
$("hint-at").addEventListener("change", () => { $("hint-model").replaceChildren(); look.llm = $("hint-at").value.trim(); connect().catch(noLlm); });
$("hint-model").addEventListener("change", (e) => { look.model = e.target.value; hintName(); saveLook(); });
$("hint-llm").addEventListener("toggle", (e) => { if (e.target.open && !$("hint-model").value) connect().catch(noLlm); });
// nothing is asked of the LLM's server before the visitor wants it: the browser may put a question of its own
async function connect(signal) {
  const names = await models(look.llm, signal);
  if (!names.length) throw new Error("The server answers, but it has no chat model yet. Load one in LM Studio, or run: ollama pull qwen3");
  if (!names.includes(look.model)) look.model = names[0];
  $("hint-model").replaceChildren(...names.map((n) => new Option(n, n, false, n === look.model)));
  hintName(); saveLook(); hintSay("");
}
// fetch gives one and the same error for a server that is off and for one that may not be asked
function noLlm(e) {
  hintSay(!(e instanceof TypeError) ? e.message : `No answer from ${look.llm}. Is the server of LM Studio or Ollama running? It also has to allow this page: in LM Studio switch on "Enable CORS" in the server settings (every website you visit can use it then, so switch it off afterwards), for Ollama set OLLAMA_ORIGINS=${location.origin}. If the browser asks whether this page may reach apps on this computer, allow it.`);
}
// text from the model goes into the page as text only
function drawHint(box, parts) {
  box.replaceChildren(...parts.map((p) => {
    const el = document.createElement(p.code ? "pre" : "p");
    el.append(...(p.code ? [p.text] : p.text.split("`").map((t, i) => (i % 2 ? Object.assign(document.createElement("code"), { textContent: t }) : t))));
    return el;
  }));
}
$("hint-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  if (asking) { asking.abort(); return; }
  const me = asking = new AbortController(), log = $("hint-log"), box = document.createElement("div"), question = $("hint-q").value.trim();
  $("hint-go").textContent = "Stop";
  log.setAttribute("aria-busy", "true");
  hintSay("Thinking…");
  let text = "", shown = { parts: [], full: false };
  try {
    if (!$("hint-model").value) await connect(me.signal);
    let diags = active && built ? built.diags : null;      // the code cannot change while a program runs
    if (!active && !working && engine) { working = true; try { await compile(); diags = built.diags; } finally { working = false; renderHist(); } }
    if (me.signal.aborted) return;
    if (question) log.append(Object.assign(document.createElement("p"), { className: "q", textContent: question }));
    log.append(box);
    $("hint-q").value = "";
    for await (const piece of answer(look.llm, look.model, messages(st.task, st.files, diags, question, said), me.signal)) {
      shown = clip(text += piece);
      drawHint(box, shown.parts);
      if (shown.parts.length) hintSay("");
      log.scrollTop = log.scrollHeight;
      if (shown.full) break;
    }
    if (shown.full) box.append(Object.assign(document.createElement("p"), { className: "none", textContent: "Cut here. The rest is yours to write." }));
    hintSay(shown.parts.length ? "" : "The model gave no answer. Try again, or choose another one below.");
  } catch (err) { if (me.signal.aborted) hintSay(""); else noLlm(err); } finally {
    me.abort();            // the model stops writing what nobody reads
    if (asking === me) {
      asking = null;
      if (shown.parts.length) said.push({ role: "user", content: question || "Give me a hint." }, { role: "assistant", content: shown.parts.map((p) => p.text).join("\n") });
    }
    if (!box.hasChildNodes()) box.remove();
    $("hint-go").textContent = "Hint";
    log.setAttribute("aria-busy", "false");
    log.scrollTop = log.scrollHeight;
  }
});

// ---------- looking back ----------
// Every stop is kept as it was on screen. Looking back puts a kept stop into the same variables the page draws from
// (stop, frames, vars, …) and draws the console again from the log up to that moment. Nothing runs meanwhile.
const looking = () => at >= 0;
const last = () => (live() ? hist.length - 1 : hist.length);       // the place in the history that means "now"
const keptOf = new Map();        // function -> its last kept stop
// `now`, with every part that equals `was` taken from there: 1,000 stops with a big array differ in a few numbers
function share(now, was) {
  if (now === was) return was;
  if (!now || !was || typeof now !== "object" || typeof was !== "object") return now;
  const keys = Object.keys(now);
  let same = keys.length === Object.keys(was).length;
  for (const k of keys) { now[k] = share(now[k], was[k]); if (now[k] !== was[k]) same = false; }
  return same ? was : now;
}
// called once a stop's values are on screen; a second look at the same stop (a new watch, another frame) replaces it
function keep() {
  flushOutput();
  const fn = frames[frameSel]?.fn, was = keptOf.get(fn);
  const k = { stop, frames, frameSel, vars: share(vars, was?.vars), watches: new Map(st.watches.map((w, i) => [w, share(watchVals[i], was?.watches.get(w))])), vals: curVals,
    out: rawBase + rawLog.length, text: stopSays.text, kind: stopSays.kind, heap: heapAt };
  const added = newStop || !hist.length;
  if (added) hist.push(k); else hist[hist.length - 1] = k;
  keptOf.set(fn, k);
  newStop = false;
  renderHist();
  if (added && rec > 0) {          // Visualize: on to the next line, until the end or VIS_MAX steps
    if (--rec > 0) {
      // the Lite engine answers a quick step at once, inside the call: every 30 ms the page gets a turn to draw
      // and to hear Stop, or a run of quick steps would hold it the whole time
      const go = () => { if (rec > 0 && live()) engine.resume("step").catch(fail); };
      if (performance.now() - turn > 30) { turn = performance.now(); setTimeout(go, 0); } else go();
    } else { refresh(); setState(`Visualize kept ${VIS_MAX} steps and stopped here. Go on by hand, or look back with the bar`, "pause"); }
  }
}
function bring(k, prev, upto) {
  ({ stop, frames, frameSel, vars } = k);
  heapAt = k.heap || null;
  renderRes();
  watchVals = st.watches.map((w) => k.watches.get(w));       // a watch added later has no value back then
  prevVals = prev ? prev.vals : new Map();
  renderWatches(); renderStack(); placeMark();
  if (stop) goTo(stop.file, stop.line);
  drawConsole(upto);
}
function show(i) {
  if (!looking()) { flushOutput(); nowSays = { text: $("state").textContent, kind: $("state").dataset.kind }; }
  at = i;
  const k = hist[i];
  bring(k, hist[i - 1], k.out);
  setState("Looking back: " + k.text, k.kind);
  renderHist();
}
function toNow() {
  if (!looking()) return;
  at = -1;
  setState(nowSays.text, nowSays.kind);
  if (live()) {
    const k = hist[hist.length - 1];
    bring(k, hist[hist.length - 2], rawBase + rawLog.length);
    if (st.watches.some((w) => !k.watches.has(w))) inspect();          // added while looking back: it has a value now
  } else {
    stop = null; frames = []; frameSel = 0; vars = { args: [], locals: [] }; watchVals = []; prevVals = new Map();
    heapAt = null;
    renderWatches(); renderStack(); placeMark(); renderRes(); drawConsole(rawBase + rawLog.length);
  }
  renderHist();
}
function forget() { toNow(); hist = []; keptOf.clear(); newStop = false; renderHist(); dropHeap(); }      // the log belongs to the code as it was
function move(d) {
  if (working || (active && phase === "running") || !hist.length) return;
  const q = (looking() ? at : last()) + d;
  if (q < 0) return;
  if (q >= last()) toNow(); else show(q);
}
// the console as it was when `upto` characters had been written in this run
function drawConsole(upto) {
  let done = rawBase ? "(Earlier output is no longer kept.)\n" : "", line = "";
  const t = new TermBuffer({ append: (x) => { done += x; }, line: (x) => { line = x; }, clear: () => { done = ""; line = ""; } });
  if (upto > rawBase) t.write(rawLog.slice(0, upto - rawBase));
  doneNode.data = done.length > 300000 ? done.slice(-200000) : done;
  lineNode.data = line;
  $("out").scrollTop = $("out").scrollHeight;
}
function renderHist() {
  // off while the program runs, while Visualize records, and while a new stop's values are still on their way
  const n = last(), pos = looking() ? at : n, off = working || rec > 0 || newStop || (active && phase === "running");
  $("hist").hidden = n < 1;
  $("h-pos").max = String(Math.max(n, 1));
  $("h-pos").value = String(pos);
  $("h-at").textContent = rec > 0 ? `${hist.length} steps kept` : pos >= hist.length ? "end" : `stop ${pos + 1} of ${hist.length}`;
  $("h-pos").setAttribute("aria-valuetext", $("h-at").textContent);
  $("h-pos").disabled = off;
  $("h-back").disabled = off || pos <= 0;
  $("h-fwd").disabled = $("h-now").disabled = off || !looking();
  const f = document.activeElement;      // a button that just turned off would drop the keyboard focus to the page
  if (f && f.disabled && $("hist").contains(f) && !off) $("h-pos").focus();
}
$("h-back").addEventListener("click", () => move(-1));
$("h-fwd").addEventListener("click", () => move(1));
$("h-now").addEventListener("click", () => toNow());
$("h-pos").addEventListener("input", (e) => { const v = +e.target.value; if (v >= last()) toNow(); else show(v); });

// ---------- console height, width of the line numbers ----------
// a bar to drag, or to move with two arrow keys [smaller, bigger]; `at` is where the pointer is, growing as the size does
function grip(el, at, keys, step, get, set) {
  el.addEventListener("pointerdown", (e) => {
    const p0 = at(e), v0 = get();
    el.setPointerCapture(e.pointerId);
    const move = (ev) => set(v0 + at(ev) - p0);
    el.addEventListener("pointermove", move);
    el.addEventListener("pointerup", () => { el.removeEventListener("pointermove", move); save(); }, { once: true });
  });
  el.addEventListener("keydown", (e) => {
    const k = keys.indexOf(e.key);
    if (k < 0) return;
    e.preventDefault();
    set(get() + (k ? step : -step));
    save();
  });
}
// a separator that takes the keyboard is a slider to a screen reader: it needs its value and range
const sayRange = (el, now, min, max) => { for (const [k, v] of [["aria-valuenow", now], ["aria-valuemin", min], ["aria-valuemax", max]]) el.setAttribute(k, v); };
function setBottom(px) {
  const max = Math.max(90, window.innerHeight - 220);
  st.bottom = Math.round(Math.min(Math.max(px, 90), max));
  $("app").style.setProperty("--bottom", st.bottom + "px");
  sayRange($("split"), st.bottom, 90, max);
}
grip($("split"), (e) => -e.clientY, ["ArrowDown", "ArrowUp"], 24, () => st.bottom, setBottom);
function setGut(px) {
  st.gut = Math.round(Math.min(Math.max(px, GUT[0]), GUT[1]));
  $("ed").style.setProperty("--gutw", st.gut + "px");
  sayRange($("gut-grip"), st.gut, GUT[0], GUT[1]);
}
grip($("gut-grip"), (e) => e.clientX, ["ArrowLeft", "ArrowRight"], 8, () => st.gut, setGut);
$("gut-grip").addEventListener("click", (e) => e.stopPropagation());      // not a click on a line number

// ---------- windows: on a wide screen Dockview places them (dock.js); below 821 px the page is one column ----------
let dock = null;
const wide = matchMedia("(min-width: 821px)");
async function windows() {
  try {
    if (wide.matches && !dock) {
      const f = file(), from = f.text;
      if (!self["dockview-core"]) await loadScript(new URL("./dockview-core.min.js", import.meta.url).href);
      if (!wide.matches || dock) return;          // the window changed size meanwhile
      const typing = document.activeElement;
      document.body.classList.add("docked");      // first: Dockview measures its box
      dock = startDock(self["dockview-core"], $("dock"), $("shelf"), st.layout, st.bottom, (l) => { st.layout = l; save(); });
      showBottom(bottomOn);
      dock.title("build", $("tab-build").textContent);
      requestAnimationFrame(() => {      // on a slow line somebody may be at it already; Dockview shows the code a frame later
        const ta = $("src"), to = ta.value, caret = [ta.selectionStart, ta.selectionEnd];
        if (f === file() && to !== from && !ta.readOnly) {      // the browser forgets the undo of a text field that is moved
          ta.value = from;
          retype(to);
          ta.setSelectionRange(...caret);
        }
        typing.focus({ preventScroll: true });
      });
    } else if (!wide.matches && dock) {
      dock.end();
      dock = null;
      document.body.classList.remove("docked");
      // back where index.html has them
      $("app").prepend(document.querySelector(".editor-pane"));
      document.querySelector(".side").append($("watch-panel"), $("stack-panel"));
      document.querySelector(".bottom").append($("console"), $("build"), $("res"), $("hints"));
      showBottom(bottomOn);
    }
  } catch (e) {
    console.warn("the windows cannot be moved in this browser; the fixed layout stays", e);
    if (!dock) document.body.classList.remove("docked");
  }
  $("wins-btn").hidden = !dock;
}
wide.addEventListener("change", windows);
$("wins-btn").addEventListener("click", () => {
  $("wins-list").innerHTML = '<legend>Show</legend>' + Object.entries(TITLES).filter(([id]) => id !== "editor").map(([id, t]) =>
    `<label><input type="checkbox" data-win="${id}"${dock.isOpen(id) ? " checked" : ""}> ${esc(t)}</label>`).join("");
  $("wins").showModal();
});
$("wins-list").addEventListener("change", (e) => {
  const id = e.target.dataset.win;
  if (!dock || !id) return;
  if (e.target.checked) dock.open(id); else dock.close(id);
});
$("wins-reset").addEventListener("click", () => { dock?.reset(); $("wins").close(); showBottom(bottomOn); });

// ---------- help and options ----------
$("help-btn").addEventListener("click", () => $("help").showModal());
$("engine").addEventListener("click", () => $("help").showModal());
$("limits").textContent = LITE_LIMITS;
$("opts-btn").addEventListener("click", () => { $("flags").value = st.flags; for (const id of ["font", "style"]) $(id).value = look[id]; $("opts").returnValue = ""; $("opts").showModal(); });
$("opts-cancel").addEventListener("click", () => $("opts").close());          // not a submit button: Enter would press it instead of Save
$("flags-default").addEventListener("click", () => { $("flags").value = DEFAULT_FLAGS; });
$("opts").addEventListener("close", () => {
  if ($("opts").returnValue !== "save") return;
  const flags = $("flags").value.trim(), changed = flags !== st.flags;
  st.flags = flags;
  for (const id of ["font", "style"]) look[id] = $(id).value;
  saveLook();
  setFont(); save();
  setState("Options saved" + (changed ? ". The gcc options are used from the next Build" : ""));
});
// the width of a character is what followCaret() counts in, so it is measured again with every font
function setFont() {
  document.documentElement.dataset.font = look.font;
  const probe = document.createElement("span");
  probe.textContent = "M".repeat(40);
  probe.style.cssText = "position:absolute;visibility:hidden;white-space:pre";
  $("hl").append(probe);
  charW = probe.getBoundingClientRect().width / 40 || 8;
  probe.remove();
}

// "Keep everything for offline use": the service worker fetches the rest of the disk image and reports back.
// Says how it goes through say(), and tells whether it worked.
async function keepAll(say) {
  try {
    const sw = navigator.serviceWorker && navigator.serviceWorker.controller;
    if (!sw) { say("This browser does not keep files for this page (a private window, or storage is switched off)."); return false; }
    const { IMAGE } = await import("./build.js");
    const size = +/\/(\d+)$/.exec((await fetch(IMAGE, { headers: { Range: "bytes=0-0" } })).headers.get("Content-Range") || "")?.[1];
    await fetch(new URL("./cc-lite.js", import.meta.url)).catch(() => {});       // the fallback engine, for a browser that needs it
    await loadFormatter().catch(() => {});
    await new Promise((ok, bad) => {
      const on = (e) => {
        const m = e.data || {};
        if (m.type !== "keep-all") return;
        if (m.error) { navigator.serviceWorker.removeEventListener("message", on); bad(new Error(m.error)); }
        else if (m.finished) { navigator.serviceWorker.removeEventListener("message", on); ok(); }
        else say(`Downloading: ${Math.round(m.done / m.of * 100)} %`);
      };
      navigator.serviceWorker.addEventListener("message", on);
      sw.postMessage({ type: "keep-all", path: IMAGE, size });
    });
    say("Done. This page now opens and works in this browser without internet.");
    return true;
  } catch (e) { say(`That did not work: ${e.message}. Try again with a working connection.`); return false; }
}
$("offline-btn").addEventListener("click", async () => {
  $("offline-btn").disabled = true;
  if (!await keepAll((t) => { $("offline-say").textContent = t; })) $("offline-btn").disabled = false;
});

// ---------- start ----------
setFont();
setBottom(st.bottom);
setGut(st.gut);
$("hint-task").value = st.task;
windows();
loadEditor(); renderBuild(); refresh();
setState("Ready. Press Run (F9), or click a line number and press Debug (F8)");
boot();
// tmp.colombus.fun/cd sends a tab here with #offline: keep everything, then close the tab. The compiler starts
// first, so its own files are kept on the way. A tab the browser will not let a page close stays open on "Done".
if (location.hash === "#offline") booting.catch(() => {}).then(async () => {
  if (await keepAll((t) => setState(t, "wait"))) { setState("Done. This page now works in this browser without internet. You can close this tab"); window.close(); }
});
