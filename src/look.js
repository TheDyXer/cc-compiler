// The Pointers and Memory windows, and the pointers' tags and wires at the code. What a pointer points to, and where
// things are drawn, comes from pointers.js; what the program holds comes from the engine (look(), memory(), place()).
import { pointers, arrows, nameArrows, picture } from "./pointers.js";

const COLORS = 6, ROWS = 16;
let PER = 16;            // bytes in a row of Memory: half as many on a phone
const hex = (n, w) => n.toString(16).padStart(w, "0");

/** page: what app.js lends: { $, esc, where(place) -> html, st(), engine(), live(), looking(), file(), goTo(), heap() ->
 *  heapState | null of the moment on screen, save(), inspect(), say(text, kind), lineEnd(line) -> px, LINE, charW() }. */
export function lookWindows(page) {
  const { $, esc } = page, shown = (id) => $(id).offsetParent !== null;
  let snap = null, list = [], keys = [];      // the moment on screen: what gdb says, every pointer, what they point to in order
  const color = (key) => `var(--p${(keys.indexOf(key) % COLORS) + 1})`;
  const lite = () => page.engine()?.name === "lite";
  const NEED = `<p class="hint">This needs the real GCC compiler and GDB; the Lite interpreter has neither.</p>`;

  /** The moment on screen changed: what gdb said then, or null when nothing is kept of it. */
  function show(s) {
    snap = s;
    list = s ? pointers(s, page.heap(), page.st().files) : [];
    keys = [...new Set(list.map((p) => p.target.key).filter(Boolean))];
    draw();
  }
  function draw() { drawCode(); drawPtrs(); drawMem(); }

  // ---------- at the code ----------
  function drawCode() {
    const box = $("tags");
    box.textContent = "";
    if (!snap || !page.st().arrows) return;
    const byName = page.st().arrows === "names", { tags, wires = [], marks = [], curves = [] } = byName ? nameArrows(list, page.file().name, page.file().text) : arrows(list, page.file().name);
    const LINE = page.LINE, y = (line) => (line - 0.5) * LINE;
    if (!tags.size && !marks.length) return;
    box.innerHTML = `<svg></svg>` + [...tags].map(([line, ts]) => ts.map((t, i) =>
      `<button type="button" tabindex="-1" class="ptag ${t.cls}" data-line="${line}" data-i="${i}" data-k="${esc(t.key)}"${t.file ? ` data-f="${esc(t.file)}" data-l="${t.line}"` : ""}${t.key ? ` style="--c:${color(t.key)}"` : ""}>${esc(t.text)}</button>`).join("")).join("");
    const end = new Map(), spot = new Map();      // line -> where its tags end; "line|key|to" -> right edge of that tag
    for (const b of box.querySelectorAll(".ptag")) {
      const line = +b.dataset.line, x = end.has(line) ? end.get(line) + (b.classList.contains("to") ? 10 : 8) : page.lineEnd(line);
      b.style.left = x + "px"; b.style.top = (line - 1) * LINE + "px";
      end.set(line, x + b.offsetWidth + (b.classList.contains("to") ? 10 : 0));
      spot.set(`${line}|${b.dataset.k}|${b.classList.contains("to")}`, x + b.offsetWidth);
    }
    // the wires run in lanes to the right of all code and tags they pass, the shortest wire in the innermost lane
    let lane = 0, html = "";
    const span = (w) => { const ls = [...w.from, w.to]; return [Math.min(...ls), Math.max(...ls)]; };
    for (const w of wires) { const [lo, hi] = span(w); for (let l = lo; l <= hi; l++) lane = Math.max(lane, (end.get(l) ?? page.lineEnd(l) - 2 * page.charW()) + 20); }
    for (const w of wires.sort((a, b) => span(a)[1] - span(a)[0] - (span(b)[1] - span(b)[0]))) {
      const [lo, hi] = span(w), x2 = spot.get(`${w.to}|${w.key}|true`), bend = (l, dir) => `Q${lane} ${y(l)} ${lane} ${y(l) + dir * 7}`;
      let d = `M${lane} ${y(lo) + 7} V${y(hi) - 7}`;
      for (const l of w.from) d += ` M${spot.get(`${l}|${w.key}|false`)} ${y(l)} H${lane - 7} ${bend(l, w.to > l ? 1 : -1)}`;
      d += ` M${x2 + 8} ${y(w.to)} H${lane - 7} ${bend(w.to, hi > w.to && lo === w.to ? 1 : -1)}`;
      if (lo < w.to && hi > w.to) d += ` M${x2 + 8} ${y(w.to)} H${lane}`;
      html += `<g data-k="${esc(w.key)}" style="--c:${color(w.key)}"><path class="w" d="${d}"/><path class="tip" d="M${x2 + 9} ${y(w.to) - 5} L${x2 + 1} ${y(w.to)} L${x2 + 9} ${y(w.to) + 5}Z"/></g>`;
      lane += 14;
    }
    const lines = page.file().text.split("\n"), px = (line, col) => page.columns(lines[line - 1].slice(0, col)) * page.charW();
    for (const m of marks) html += `<rect class="w" data-k="${esc(m.key)}" style="--c:${color(m.key)}" x="${px(m.line, m.col) - 2}" y="${y(m.line) - 9}" width="${m.len * page.charW() + 4}" height="18" rx="3"/>`;
    curves.forEach(({ key, from, to }, i) => {
      const x1 = px(from.line, from.col + from.len) + 3, y1 = y(from.line), y2 = y(to.line), back = from.line === to.line && to.col < from.col;
      const x2 = from.line === to.line && !back ? px(to.line, to.col) - 3 : px(to.line, to.col + to.len) + 3, out = Math.max(x1, x2) + 50 + Math.abs(y2 - y1) / 5 + i * 6;
      const d = from.line !== to.line ? `M${x1} ${y1} C${out} ${y1} ${out} ${y2} ${x2 + 8} ${y2}` : back ? `M${px(from.line, from.col) - 3} ${y1} H${x2 + 8}` : `M${x1} ${y1} H${x2 - 8}`;
      const tip = from.line === to.line && !back ? `M${x2 - 9} ${y2 - 5} L${x2} ${y2} L${x2 - 9} ${y2 + 5}Z` : `M${x2 + 9} ${y2 - 5} L${x2} ${y2} L${x2 + 9} ${y2 + 5}Z`;
      html += `<g data-k="${esc(key)}" style="--c:${color(key)}"><path class="w" d="${d}"/><path class="tip" d="${tip}"/></g>`;
    });
    const svg = box.firstChild;
    svg.setAttribute("width", lane + 20); svg.setAttribute("height", (page.st().files[page.st().cur].text.split("\n").length + 1) * LINE);
    svg.innerHTML = html;
  }
  // one target alone while the mouse is on one of its tags
  for (const [type, on] of [["mouseover", true], ["mouseout", false]]) for (const id of ["tags", "ptrs-body"]) $(id).addEventListener(type, (e) => {
    const k = e.target.closest?.("[data-k]")?.dataset.k;
    if (!k) return;
    for (const box of ["tags", "ptrs-body"]) for (const n of $(box).querySelectorAll("[data-k]")) n.classList.toggle("dim", on && n.dataset.k !== k);
  });
  const jump = (e) => { const b = e.target.closest("[data-f]"); if (b) page.goTo(b.dataset.f, +b.dataset.l, true); };
  $("tags").addEventListener("click", jump);

  // ---------- Pointers ----------
  function drawPtrs() {
    const st = page.st();
    for (const r of $("arrows").querySelectorAll("input")) r.checked = r.value === (st.arrows || "");
    for (const r of $("ptr-view").querySelectorAll("input")) r.checked = r.value === (st.ptrview || "list");
    if (!shown("ptrs")) return;
    const body = $("ptrs-body");
    if (lite()) { body.innerHTML = NEED; return; }
    if (!snap) { body.innerHTML = `<p class="hint">${page.looking() ? "Nothing is kept about the pointers of this moment: they were not shown then." : "Shows every pointer and what it points to, while the program is paused. Set a breakpoint and press Debug."}</p>`; return; }
    const note = page.heap() ? "" : `<p class="hint">Tick Track memory in Resources, then build again, to see which <code>malloc</code> a pointer's memory came from, and the blocks in the picture.</p>`;
    if (st.ptrview === "pic") {
      const p = picture(snap, list, page.heap()), tip = ([x, y, d]) => (d === "r" ? `M${x - 9} ${y - 5} L${x} ${y} L${x - 9} ${y + 5}Z` : d === "l" ? `M${x + 9} ${y - 5} L${x} ${y} L${x + 9} ${y + 5}Z` : `M${x - 5} ${y + 9} L${x} ${y} L${x + 5} ${y + 9}Z`);
      body.innerHTML = note + `<div class="pic" tabindex="0" role="img" aria-label="Functions and memory blocks with arrows between them. List shows the same as text" style="height:${p.h}px;min-width:${p.w}px">` +
        `<svg width="${p.w}" height="${p.h}">${p.edges.map((e) => `<g data-k="${esc(e.key)}" style="--c:${color(e.key)}"><path class="w" d="${e.path}"/><path class="tip" d="${tip(e.tip)}"/></g>`).join("")}</svg>` +
        p.boxes.map((b) => `<div class="pbox ${b.kind}" style="left:${b.x}px;top:${b.y}px;width:${b.w}px"><b>${esc(b.title)}</b>${b.rows.map((r) => `<div class="pv${r.bad ? " bad" : ""}"><span>${esc(r.n)}</span>${r.key ? `<u style="--c:${color(r.key)}"></u>` : `<em title="${esc(r.v)}">${esc(r.v)}</em>`}</div>`).join("")}</div>`).join("") + "</div>" +
        (p.more ? `<p class="hint">${p.more} more block${p.more === 1 ? "" : "s"} in use, not drawn: no pointer shown here leads there, or there are too many.</p>` : "");
      return;
    }
    if (!list.length) { body.innerHTML = note + `<p class="hint">There are no pointers here.</p>`; return; }
    const BAD = ["freed", "dead", "bad"], MAX = 300;
    const at = (p) => (p.file ? `<button class="jump" data-f="${esc(p.file)}" data-l="${p.line}">${esc(p.name)}</button>` : esc(p.name));
    const to = (t) => esc(t.label) + (t.file && t.kind !== "freed" ? `, ${page.where(t)}` : t.file ? ` (${page.where(t)})` : "");
    body.innerHTML = note + `<table class="rt ptrt"><thead><tr><th>Pointer</th><th>Points to</th><th>Type</th><th>In</th></tr></thead><tbody>` +
      list.slice(0, MAX).map((p) => `<tr data-k="${esc(p.target.key)}"${BAD.includes(p.target.kind) ? ` class="bad"` : ""}><td><i class="sw"${p.target.key ? ` style="--c:${color(p.target.key)}"` : ""}></i>${at(p)}</td><td>${to(p.target)}</td><td>${esc(p.type)}</td><td>${esc(p.fn ? p.fn + "()" : p.inside ? "the " + p.inside : "outside functions")}</td></tr>`).join("") + "</tbody></table>" +
      (list.length > MAX ? `<p class="hint">and ${list.length - MAX} more</p>` : "");
  }
  $("ptrs-body").addEventListener("click", jump);
  $("ptr-view").addEventListener("change", (e) => { page.st().ptrview = e.target.value; page.save(); drawPtrs(); });
  $("arrows").addEventListener("change", (e) => {
    const st = page.st();
    st.arrows = e.target.value;
    if (st.arrows && !st.track) { st.track = true; page.say("Arrows on. Memory is tracked too, from the next Build, so they can show which malloc a pointer's memory came from"); }
    page.save();
    page.tracking();
    need();
    draw();
  });

  // ---------- Memory ----------
  let at = null, bytes = null, before = new Map(), now = new Map(), maps = [], cell = 0, half = "", busy = 0;
  const readable = () => page.live() && !page.looking() && !lite();
  async function readMem() {
    if (!readable() || !shown("mem")) return;
    const my = ++busy, eng = page.engine();
    try {
      PER = innerWidth > 820 ? 16 : 8;
      if (at == null) at = snap ? Math.floor(snap.low / PER) * PER : await eng.place("$sp", 0);
      const [b, m] = await Promise.all([eng.memory(at, ROWS * PER), eng.maps()]);
      if (my !== busy || !b) return;
      bytes = b; maps = m || [];
      b.forEach((v, i) => now.set(at + i, v));
    } catch (e) { console.warn("memory", e); }
    drawMem();
  }
  /** A new stop: what was read at the last one is what a change is measured against. */
  function stopped() { before = now; now = new Map(); bytes = null; readMem(); }
  function drawMem() {
    if (!shown("mem")) return;
    const body = $("mem-body"), on = readable();
    for (const id of ["mem-at", "mem-up", "mem-down", "mem-go"]) $(id).disabled = !on;
    if (lite()) { body.innerHTML = NEED; return; }
    if (!on) { body.innerHTML = `<p class="hint">${page.looking() ? "Memory is shown as it is now, not for a moment you look back to. Press Back to now." : "Shows the bytes of the program's memory, while it is paused. Set a breakpoint and press Debug."}</p>`; return; }
    if (!bytes) { body.innerHTML = `<p class="hint">Reading…</p>`; return; }
    // what lies where: variables of every function on the stack, globals, blocks from malloc
    const heap = page.heap(), things = [];
    if (snap) for (const f of [...snap.frames, { fn: "", vars: snap.globals }]) for (const v of f.vars) if (v.a) things.push({ a: v.a, s: v.s, n: v.n + (f.fn && f.fn !== snap.frames[0].fn ? ` (${f.fn})` : ""), t: v.t, c: "v" });
    if (heap) for (const id of heap.live.values()) { const b = heap.blocks[id]; things.push({ a: b.addr, s: b.size, n: `${b.size} B block${b.line ? `, line ${b.line}` : ""}`, t: "from malloc", c: "b" }); }
    const of = (a) => things.find((t) => a >= t.a && a < t.a + t.s);
    const place = maps.find((m) => at >= m.from && at < m.to);
    const rows = [];
    for (let r = 0; r < ROWS; r++) {
      const base = at + r * PER, names = [], cells = [];
      let text = "";
      for (let i = 0; i < PER; i++) {
        const v = bytes[r * PER + i], a = base + i, t = of(a), k = r * PER + i;
        if (t && !names.includes(t.n) && names.length < 4) names.push(t.n);
        const changed = v != null && before.has(a) && before.get(a) !== v;
        cells.push(`<td role="gridcell" data-k="${k}" tabindex="${k === cell ? 0 : -1}" class="${t ? t.c + (a === t.a ? " st" : "") : ""}${changed ? " chg" : ""}"${t ? ` title="${esc(t.n)}: ${esc(t.t)}, byte ${a - t.a}"` : ""}>${v == null ? "--" : hex(v, 2)}</td>`);
        text += v == null ? " " : v >= 32 && v < 127 ? String.fromCharCode(v) : "·";
      }
      rows.push(`<tr role="row"><th scope="row">${hex(base, 12)}</th>${cells.join("")}<td class="asc">${esc(text)}</td><td class="nm">${esc(names.join(", "))}</td></tr>`);
    }
    const had = body.contains(body.ownerDocument.activeElement) && body.ownerDocument.activeElement.dataset.k;
    body.innerHTML = `<p class="hint">${place ? `${esc(place.name || "memory from malloc or the system")}, ${place.perm[0] === "r" ? "can be read" : "cannot be read"}${place.perm[1] === "w" ? " and written" : ""}${place.perm[2] === "x" ? ", holds code" : ""}. ` : "Nothing is mapped here. "}Arrow keys move, two hex digits change a byte.</p>` +
      `<table class="memt" role="grid" aria-label="Memory from ${hex(at, 12)}"><thead><tr role="row"><th scope="col">Address</th>${[...Array(PER).keys()].map((i) => `<th scope="col">${hex(i, 1)}</th>`).join("")}<th scope="col">Text</th><th scope="col">What is here</th></tr></thead><tbody>${rows.join("")}</tbody></table>`;
    if (had != null) focusCell(cell);
    // the places to jump to
    const opts = ["stack:The stack", ...(heap && heap.live.size ? ["heap:Memory from malloc"] : []), ...(snap && snap.globals.length ? ["glob:Global variables"] : []), "code:The code of main", ...(snap ? snap.frames[0].vars.map((v) => `=${v.n}:${v.n}`) : [])];
    const html = `<option value="">Jump to…</option>` + [...new Set(opts)].map((o) => { const i = o.indexOf(":"); return `<option value="${esc(o.slice(0, i))}">${esc(o.slice(i + 1))}</option>`; }).join("");
    if ($("mem-go").innerHTML !== html) $("mem-go").innerHTML = html;
  }
  function focusCell(k) {
    cell = Math.max(0, Math.min(ROWS * PER - 1, k));
    for (const c of $("mem-body").querySelectorAll("td[data-k]")) c.tabIndex = +c.dataset.k === cell ? 0 : -1;
    $("mem-body").querySelector(`td[data-k="${cell}"]`)?.focus({ preventScroll: false });
  }
  function moveTo(a) { PER = innerWidth > 820 ? 16 : 8; at = Math.max(0, Math.floor(a / PER) * PER); bytes = null; cell = 0; half = ""; return readMem(); }
  async function goMem(text) {
    if (!text || !readable()) return;
    try { const a = await page.engine().place(text, page.frame()); if (a != null) { await moveTo(a); cell = a - at; drawMem(); } }
    catch (e) { page.say(`Memory: ${e.message}`, "err"); }
  }
  $("mem-form").addEventListener("submit", (e) => { e.preventDefault(); goMem($("mem-at").value.trim()); });
  $("mem-up").addEventListener("click", () => { if (at != null) moveTo(at - ROWS * PER); });
  $("mem-down").addEventListener("click", () => { if (at != null) moveTo(at + ROWS * PER); });
  $("mem-go").addEventListener("change", (e) => {
    const v = e.target.value, heap = page.heap();
    e.target.value = "";
    if (v === "stack" && snap) moveTo(snap.low);
    else if (v === "heap" && heap) moveTo(Math.min(...[...heap.live.values()].map((id) => heap.blocks[id].addr)));
    else if (v === "glob" && snap) moveTo(Math.min(...snap.globals.filter((g) => g.a).map((g) => g.a)));
    else if (v === "code") goMem("main");
    else if (v.startsWith("=")) goMem("&" + v.slice(1));
  });
  $("mem-body").addEventListener("click", (e) => { const c = e.target.closest("td[data-k]"); if (c) { half = ""; focusCell(+c.dataset.k); } });
  $("mem-body").addEventListener("keydown", async (e) => {
    const c = e.target.closest("td[data-k]");
    if (!c || e.ctrlKey || e.altKey || e.metaKey) return;
    const k = +c.dataset.k, d = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -PER, ArrowDown: PER }[e.key];
    if (d) {
      e.preventDefault(); half = "";
      if (k + d < 0 || k + d >= ROWS * PER) { await moveTo(at + (d < 0 ? -PER : PER)); focusCell(k); drawMem(); } else { drawCell(k); focusCell(k + d); }
    } else if (e.key === "Escape") { half = ""; drawCell(k); }
    else if (/^[0-9a-f]$/i.test(e.key) && bytes && bytes[k] != null) {
      e.preventDefault();
      if (!half) { half = e.key; c.textContent = half.toLowerCase() + "_"; return; }
      const v = parseInt(half + e.key, 16);
      half = "";
      try { await page.engine().poke(at + k, [v]); } catch (err) { drawCell(k); page.say(`Memory: this byte cannot be changed (${err.message})`, "err"); return; }
      focusCell(k + 1);
      await page.inspect();          // the watches, the pointers and the kept stop show it too
      await readMem();
      focusCell(cell);
    }
  });
  const drawCell = (k) => { const c = $("mem-body").querySelector(`td[data-k="${k}"]`); if (c && bytes) c.textContent = bytes[k] == null ? "--" : hex(bytes[k], 2); };

  // ---------- when there is something to ask ----------
  const want = () => !lite() && (page.st().arrows || shown("ptrs") || shown("mem"));
  function need() { if (want() && !snap && page.live() && !page.looking()) page.inspect(); }
  for (const id of ["ptrs", "mem"]) {
    let was = false;
    new ResizeObserver(() => { const v = shown(id); if (v && !was) { need(); if (id === "mem") readMem(); draw(); } was = v; }).observe($(id));
  }
  drawPtrs();
  return { show, draw: drawCode, want, stopped, reset() { snap = null; list = []; before = new Map(); now = new Map(); bytes = null; at = null; draw(); } };
}
