// What the pointers of a paused program point to, in words, and what is drawn of it: the tags and wires at the code,
// the boxes of the picture. Plain functions of what gdb says (gdb-look.js) and of the heap tracker's log (heap.js).
import { bytes } from "./heap.js";

const CALM = ["null", "unset"], BAD = ["freed", "dead", "bad"];

/** Every pointer of the snapshot: { name, type, at, to, frame (-1 global, -2 in a block), fn, file, line, own,
 *  target: { kind, label, file, line, key } }. kind: as in gdb-look.js, or block | freed | unset. key: the same for
 *  everything that points to the same thing, "" for what is nothing to point at.
 *  st: heapState() of the same moment, null when memory is not tracked. files: the code, as text. */
export function pointers(snap, st, files) {
  const nth = new Map(), of = new Map();      // block id -> which one of its line; line -> how many
  for (const b of st ? st.blocks : []) { const k = b.file + ":" + b.line, n = (of.get(k) || 0) + 1; of.set(k, n); nth.set(b.id, n); }
  const blockName = (b) => `${bytes(b.size)} block` + (b.line && of.get(b.file + ":" + b.line) > 1 ? ` ${nth.get(b.id)} of line ${b.line}` : "");
  const holds = (b, a) => a >= b.addr && a < b.addr + Math.max(b.size, 1);
  const blockAt = (a) => { if (!st) return null; for (const id of st.live.values()) if (holds(st.blocks[id], a)) return st.blocks[id]; return null; };
  const goneAt = (a) => { if (st) for (let i = st.blocks.length - 1; i >= 0; i--) if (st.blocks[i].freed && holds(st.blocks[i], a)) return st.blocks[i]; return null; };
  const isFor = (file, line) => /^\s*for\b/.test((files.find((f) => f.name === file)?.text.split("\n") || [])[line - 1] || "");
  const target = (p) => {
    const t = (kind, label, file = "", line = 0, key = "") => ({ kind, label, file, line, key });
    if (p.set === 0 || (p.set === 2 && !isFor(p.f, p.l))) return t("unset", "not set yet");
    if (p.k === "null") return t("null", "NULL");
    if (p.k === "var") return t("var", p.lb, p.tf, p.tl, `v${p.to}:${p.lb}`);
    if (p.k === "end") return t("end", `just past the end of ${p.lb}`, p.tf, p.tl, `e${p.to}`);
    if (p.k === "fn") return t("fn", p.lb, p.tf, p.tl, `f${p.to}`);
    if (p.k === "text") return t("text", JSON.stringify(p.lb));
    if (p.k === "mem" || p.k === "bad" || p.k === "static") {
      const b = blockAt(p.to);
      if (b) return t("block", blockName(b) + (p.to > b.addr ? `, ${p.to - b.addr} bytes in` : ""), b.file, b.line, `b${b.id}`);
      const g = goneAt(p.to);
      if (g) return t("freed", g.freed.line ? `memory freed on line ${g.freed.line}` : "freed memory", g.freed.file, g.freed.line);
    }
    if (p.k === "static") return t("static", "the program's own data");
    if (p.k === "stack") return t("stack", "the stack, where no variable is");
    if (p.k === "far") return t("far", "the stack of an earlier call, not shown");
    if (p.k === "dead") return t("dead", "a function that has returned");
    if (p.k === "bad") return t("bad", "nothing (no memory there)");
    return t("mem", st ? "memory that is not from malloc" : "memory, maybe from malloc");
  };
  return snap.ptrs.map((p) => {
    const b = p.fr === -2 ? blockAt(p.own) : null;
    return { name: p.n, type: p.t, at: p.at, to: p.to, frame: p.fr, fn: p.fr >= 0 ? snap.frames[p.fr].fn : "", file: p.f, line: p.l, own: p.own, inside: b ? blockName(b) : "", target: target(p) };
  });
}

/** What to draw at the code of one file: tags at the ends of lines, wires between lines.
 *  { tags: Map(line -> [{ text, cls: "" | "to" | "bad" | "calm", key, file, line }]), wires: [{ key, from: [lines], to: line }], keys: [key] }
 *  A pointer variable gets one tag on the line that declares it (of a recursive function, for the innermost call); what it points
 *  to gets one filled tag on its own line, naming who points there. A wire only inside the file. */
export function arrows(list, name) {
  const tags = new Map(), wires = new Map(), who = new Map(), keys = [], said = new Set(), MAX = 3;
  const add = (line, t) => { if (!tags.has(line)) tags.set(line, []); tags.get(line).push(t); };
  const hidden = new Map();      // line -> how many more than MAX
  for (const p of list) {
    if (p.frame === -2 || p.file !== name || !p.line || p.target.kind === "unset" || said.has(p.name + ":" + p.line)) continue;
    said.add(p.name + ":" + p.line);
    const t = p.target;
    if ((tags.get(p.line) || []).length >= MAX) { hidden.set(p.line, (hidden.get(p.line) || 0) + 1); continue; }
    if (t.key && !keys.includes(t.key)) keys.push(t.key);
    add(p.line, { text: `${p.name} → ${t.label}${t.file && t.file !== name ? `, ${t.file}` : ""}`, cls: BAD.includes(t.kind) ? "bad" : CALM.includes(t.kind) || !t.key ? "calm" : "", key: t.key, file: t.file, line: t.line });
    if (!t.key || t.file !== name || !t.line) continue;
    if (!who.has(t.key)) who.set(t.key, { line: t.line, label: t.label.replace(/, \d+ bytes in$/, ""), names: [] });
    if (!who.get(t.key).names.includes(p.name)) who.get(t.key).names.push(p.name);
    if (p.line === t.line) continue;          // its tag stands next to the filled one
    if (!wires.has(t.key)) wires.set(t.key, { key: t.key, from: [], to: t.line });
    if (!wires.get(t.key).from.includes(p.line)) wires.get(t.key).from.push(p.line);
  }
  for (const [line, n] of hidden) add(line, { text: `and ${n} more`, cls: "calm", key: "", file: "", line: 0 });
  for (const [key, w] of who) {
    const t = { text: `${w.label} ◂ ${w.names.slice(0, 4).join(", ")}${w.names.length > 4 ? ", …" : ""}`, cls: "to", key, file: "", line: 0 };
    add(w.line, t);          // the last one on its line, where the wire arrives
  }
  return { tags, wires: [...wires.values()], keys };
}

const ident = (n) => /^\w*/.exec(n)[0];
// where a word stands in a line of code: after a * if it does so anywhere (its declaration), else the first one
function spot(line, word) {
  const at = (re) => { const m = re.exec(line); return m ? { col: m.index + m[0].length - word.length, len: word.length } : null; };
  return word ? at(new RegExp(`[*]\\s*${word}\\b`)) || at(new RegExp(`\\b${word}\\b`)) : null;
}
/** The other way to draw the same: from the pointer's own name to the name of what it points to, across the code.
 *  text: the file's. { marks: [{ line, col, len, key }], curves: [{ key, from, to }] (from, to: marks), tags: as in arrows(),
 *  for what has no name to go to in this file, keys }. */
export function nameArrows(list, name, text) {
  const a = arrows(list, name), lines = text.split("\n"), marks = [], curves = [], said = new Set(), left = new Map();
  const mark = (line, p, key) => { const old = marks.find((m) => m.line === line && m.col === p.col && m.key === key); if (old) return old; const m = { line, ...p, key }; marks.push(m); return m; };
  for (const p of list) {
    const t = p.target, id = p.name + ":" + p.line;
    if (p.frame === -2 || p.file !== name || !p.line || said.has(id)) continue;
    said.add(id);
    if (!t.key || t.file !== name || !t.line) continue;
    const word = t.kind === "block" ? /\b(malloc|calloc|realloc|reallocarray|aligned_alloc|strdup|strndup|getline|asprintf|new)\b/.exec(lines[t.line - 1] || "")?.[1] : t.kind === "end" ? ident(t.label.replace("just past the end of ", "")) : ident(t.label);
    const from = spot(lines[p.line - 1] || "", ident(p.name)), to = spot(lines[t.line - 1] || "", word);
    if (!from || !to) continue;
    left.set(`${p.name} → `, true);
    curves.push({ key: t.key, from: mark(p.line, from, t.key), to: mark(t.line, to, t.key) });
  }
  // the tags of the other style stay for the pointers that got no arrow
  const tags = new Map();
  for (const [line, ts] of a.tags) {
    const rest = ts.filter((t) => t.cls !== "to" && !(t.key && curves.some((c) => c.from.line === line && c.key === t.key && left.has(t.text.slice(0, t.text.indexOf("→") + 2)))));
    if (rest.length) tags.set(line, rest);
  }
  return { marks, curves, tags, keys: a.keys };
}

// the picture: the size of its parts, px
export const BOX = { w: 210, head: 22, row: 22, gapX: 70, gapY: 18, pad: 16, fw: 240 };
/** The boxes of the picture: the functions on the left, the blocks from malloc to the right of them, by how many pointers
 *  away they are. { boxes: [{ x, y, w, h, title, kind: "fn" | "block", rows: [{ n, v, key, bad }] }], edges: [{ key, path: "M…", tip: [x, y, "r" | "l" | "u"] }],
 *  w, h, keys, more: blocks left out }. list: pointers() of the same snapshot. */
export function picture(snap, list, st) {
  const B = BOX, boxes = [], edges = [], keys = [], at = new Map();      // at: own address -> [box, first row] of a variable or block
  const ptr = new Map(list.map((p) => [p.at + ":" + p.to, p]));
  const key = (k) => { if (k && !keys.includes(k)) keys.push(k); return k; };
  const words = (p) => (p.target.kind === "freed" ? "freed memory" : p.target.kind === "dead" ? "a returned function" : p.target.kind === "bad" ? "no memory there" : p.target.label);
  let y = B.pad + 14;
  const rowsOf = (v, prefix, on) => {
    if (!on) return [{ n: prefix, v: "not set yet" }];
    return (v.rows.length ? v.rows : [{ n: "", v: "…", to: null }]).map((r) => ({ n: prefix + (r.n && prefix && !r.n.startsWith("[") ? "." : "") + r.n, v: r.v, to: r.to, own: v.a }));
  };
  const put = (box) => { box.h = B.head + box.rows.length * B.row; boxes.push(box); return box; };
  const isOn = (p) => p.set === 1 || (p.set === 2 && list.some((q) => q.own === p.a && q.target.kind !== "unset"));
  const groups = [...snap.frames.map((f) => ({ title: f.fn + "()", vars: f.vars })), ...(snap.globals.length ? [{ title: "outside functions", vars: snap.globals }] : [])];
  for (const g of groups) {
    const box = { x: B.pad, y, w: B.fw, title: g.title, kind: "fn", rows: [] };
    for (const v of g.vars) { const rows = rowsOf(v, v.n, isOn(v)); if (v.a) at.set(v.a, [box, box.rows.length, rows.length, v.s]); box.rows.push(...rows); }
    put(box);
    y += box.h + B.gapY;
  }
  // the blocks, breadth first from the variables: the column is the distance
  const blockOf = (a) => snap.objs.find((o) => a >= o.a && a < o.a + Math.max(o.s, 1));
  const col = new Map(), free = [], order = [];
  let todo = boxes.flatMap((b) => b.rows.map((r) => r.to)).filter(Boolean).map(blockOf).filter(Boolean);
  for (let c = 0; todo.length && c < 60; c++) {
    const here = [];
    for (const o of todo) if (!col.has(o)) { col.set(o, c); here.push(o); order.push(o); }
    todo = here.flatMap((o) => o.rows.map((r) => r.to)).filter(Boolean).map(blockOf).filter(Boolean);
  }
  const title = (o) => { const id = st ? st.live.get(o.a) : null, b = id != null ? st.blocks[id] : null; return `${bytes(o.s)}${b && b.line ? `, line ${b.line}` : ""}`; };
  const from = new Map();      // block -> y of the first row that points to it
  const note = (rows, box) => rows.forEach((r, i) => { const o = r.to && blockOf(r.to); if (o && !from.has(o)) from.set(o, box.y + B.head + i * B.row); });
  for (const b of boxes) note(b.rows, b);
  for (const o of order) {
    const c = col.get(o), box = { x: B.pad + B.fw + B.gapX + c * (B.w + B.gapX), y: 0, w: B.w, title: title(o), kind: "block", rows: rowsOf({ rows: o.rows, a: o.a }, "", true) };
    box.y = Math.max(free[c] ?? B.pad + 14, c ? (from.get(o) ?? 0) - B.head : 0);
    put(box);
    free[c] = box.y + box.h + B.gapY;
    at.set(o.a, [box, 0, box.rows.length, o.s]);
    note(box.rows, box);
  }
  // the arrows
  for (const box of boxes) box.rows.forEach((r, i) => {
    if (!r.to && r.to !== 0) return;
    const p = [...list].find((q) => q.own === r.own && q.to === r.to && (q.name === r.n || q.name.endsWith(r.n)));
    if (!p) { if (r.to === 0 && !r.v) r.v = "NULL"; return; }
    const t = p.target, o = t.kind === "block" ? blockOf(p.to) : null, v = t.kind === "var" ? snap.frames.flatMap((f) => f.vars).concat(snap.globals).find((x) => x.a && p.to >= x.a && p.to < x.a + Math.max(x.s, 1)) : null;
    const hit = o ? at.get(o.a) : v ? at.get(v.a) : null;
    if (!hit) { r.v = words(p); r.bad = BAD.includes(t.kind); return; }
    r.key = key(t.key);
    const x1 = box.x + box.w - 12, y1 = box.y + B.head + (i + 0.5) * B.row, [tb, row] = hit;
    if (o && tb.x > box.x) {
      const x2 = tb.x - 2, y2 = tb.y + B.head / 2, m = (x2 - x1) / 2;
      edges.push({ key: r.key, path: `M${x1} ${y1} C${x1 + m} ${y1} ${x2 - m} ${y2} ${x2 - 8} ${y2}`, tip: [x2, y2, "r"] });
    } else if (o) {
      // back to a block on the left or to itself: under the boxes, up into its bottom
      const low = Math.max(box.y + box.h, tb.y + tb.h) + 10 + (edges.length % 3) * 3, x2 = tb.x + tb.w / 2 + (i % 4) * 8;
      edges.push({ key: r.key, path: `M${x1} ${y1} H${box.x + box.w + 14} V${low} H${x2} V${tb.y + tb.h + 8}`, tip: [x2, tb.y + tb.h + 1, "u"] });
    } else {
      const x2 = tb.x + tb.w + 2, y2 = tb.y + B.head + (row + 0.5) * B.row, out = tb.x + tb.w + 26 + (i % 5) * 6;
      edges.push({ key: r.key, path: `M${x1} ${y1} C${out} ${y1} ${out} ${y2} ${x2 + 8} ${y2}`, tip: [x2, y2, "l"] });
    }
  });
  const right = Math.max(0, ...boxes.map((b) => b.x + b.w)), bottom = Math.max(0, ...boxes.map((b) => b.y + b.h));
  return { boxes, edges, keys, w: right + B.pad + 30, h: bottom + B.pad + 24, more: st ? Math.max(0, st.live.size - order.length) : 0 };
}
