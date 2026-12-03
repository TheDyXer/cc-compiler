// What is drawn of the pointers (src/pointers.js), from hand-made snapshots. What gdb says is tested in engine-gcc.test.mjs.
import test from "node:test";
import assert from "node:assert/strict";
import { pointers, arrows, nameArrows, picture, BOX } from "../src/pointers.js";
import { heapState } from "../src/heap.js";

const ptr = (n, fr, l, k, lb = "", tl = 0, more = {}) => ({ n, t: "int *", at: 0x100 + l, to: 0x900, fr, own: 0x100 + l, f: "a.c", l, set: 1, k, lb, tf: tl ? "a.c" : "", tl, ...more });
const snap = (ptrs, more = {}) => ({ frames: [{ fn: "inner", file: "a.c", line: 3, vars: [] }, { fn: "main", file: "a.c", line: 30, vars: [] }], globals: [], ptrs, objs: [], low: 0, top: 0, ...more });
const list = (ptrs, st = null, files = [{ name: "a.c", text: "" }]) => pointers(snap(ptrs), st, files);
const text = (a, line) => (a.tags.get(line) || []).map((t) => (t.cls ? t.cls + ": " : "") + t.text);

test("pointers to one thing share a wire and a filled tag that names them", () => {
  const a = arrows(list([ptr("p", 0, 3, "var", "t[1]", 20), ptr("q", 1, 21, "var", "t[1]", 20), ptr("r", 1, 22, "var", "x", 19, { to: 0x700 })]), "a.c");
  assert.deepEqual(text(a, 3), ["p → t[1]"]);
  assert.deepEqual(text(a, 20), ["to: t[1] ◂ p, q"]);
  assert.deepEqual(text(a, 19), ["to: x ◂ r"]);
  assert.deepEqual(a.wires, [{ key: "v2304:t[1]", from: [3, 21], to: 20 }, { key: "v1792:x", from: [22], to: 19 }]);
  assert.deepEqual(a.keys, ["v2304:t[1]", "v1792:x"]);
});

test("another file, NULL, freed, text: a tag and no wire; on the same line no wire either", () => {
  const a = arrows(list([ptr("p", 0, 3, "var", "t", 20, { tf: "b.c" }), ptr("n", 0, 4, "null", "", 0, { to: 0 }), ptr("d", 0, 5, "dead"), ptr("s", 0, 6, "text", 'a"b'), ptr("self", 0, 7, "var", "self", 7)]), "a.c");
  assert.deepEqual(text(a, 3), ["p → t, b.c"]);
  assert.deepEqual([a.tags.get(3)[0].file, a.tags.get(3)[0].line], ["b.c", 20]);
  assert.deepEqual(text(a, 4), ["calm: n → NULL"]);
  assert.deepEqual(text(a, 5), ["bad: d → a function that has returned"]);
  assert.deepEqual(text(a, 6), ['calm: s → "a\\"b"']);
  const st = heapState([{ op: 1, addr: 0x900, size: 8, file: "a.c", line: 5 }]);
  assert.deepEqual(text(arrows(list([ptr("f", 0, 8, "far")], st), "a.c"), 8), ["calm: f → the stack of an earlier call, not shown"], "a call too far out to be shown: no block, nothing bad");
  assert.deepEqual(text(a, 7), ["self → self", "to: self ◂ self"]);
  assert.deepEqual(a.wires, []);
  assert.deepEqual(arrows(list([ptr("p", 0, 3, "var", "t", 20)]), "other.c").tags.size, 0);
});

test("the other style: from name to name; a tag where there is no name to go to", () => {
  const code = ["", "", "int sum(struct node *p)", "", "", "", "    int t[3], *mid = &t[1];", "    char *old = malloc(8), *n = NULL;", "    struct node *q = find(p), *far;"].join("\n");
  const st = heapState([{ op: 1, addr: 0x900, size: 8, file: "a.c", line: 8 }]);
  const a = nameArrows(list([ptr("p", 0, 3, "mem"), ptr("mid", 0, 7, "var", "t[1]", 7, { to: 0x200 }), ptr("old", 0, 8, "mem"), ptr("n", 0, 8, "null", "", 0, { to: 0 }), ptr("far", 0, 9, "var", "x", 4, { tf: "b.c", to: 0x300 })], st), "a.c", code);
  assert.deepEqual(a.curves.map((c) => [c.from.line, c.from.col, c.from.len, c.to.line, c.to.col, c.to.len]), [[3, 21, 1, 8, 16, 6], [7, 15, 3, 7, 8, 1], [8, 10, 3, 8, 16, 6]]);
  assert.equal(a.marks.length, 5, "malloc is marked once");
  assert.deepEqual([...a.tags].map(([l, ts]) => [l, ts.map((t) => t.text)]), [[8, ["n → NULL"]], [9, ["far → x, b.c"]]]);
});

test("recursion shows the innermost call; many pointers on a line are cut; what is not set has no tag", () => {
  const a = arrows(list([ptr("p", 0, 3, "null", "", 0, { to: 0 }), ptr("p", 1, 3, "var", "x", 9), ...[0, 1, 2, 3, 4].map((i) => ptr(`n[${i}]`, 1, 8, "null", "", 0, { to: 0 })), ptr("u", 1, 12, "var", "x", 9, { set: 0 })]), "a.c");
  assert.deepEqual(text(a, 3), ["calm: p → NULL"]);
  assert.deepEqual(text(a, 8), ["calm: n[0] → NULL", "calm: n[1] → NULL", "calm: n[2] → NULL", "calm: and 2 more"]);
  assert.equal(a.tags.has(12), false);
  assert.deepEqual(a.wires, []);
});

test("blocks: by the tracker's log, counted per line when there are several; a freed one is named by its free", () => {
  const st = heapState([{ op: 1, addr: 0x900, size: 16, file: "a.c", line: 5 }, { op: 1, addr: 0xa00, size: 2048, file: "a.c", line: 5 }, { op: 1, addr: 0x5000, size: 8, file: "a.c", line: 6 }, { op: 2, addr: 0x5000, size: 0, file: "a.c", line: 7 }]);
  const says = (to, k = "mem") => { const t = list([ptr("p", 0, 3, k, "", 0, { to })], st)[0].target; return `${t.kind} ${t.label} ${t.line}`; };
  assert.equal(says(0x900), "block 16 B block 1 of line 5 5");
  assert.equal(says(0xa08), "block 2.0 KB block 2 of line 5, 8 bytes in 5");
  assert.equal(says(0x5000), "freed memory freed on line 7 7");
  assert.equal(says(0x5000, "bad"), "freed memory freed on line 7 7");
  assert.equal(says(0x9000), "mem memory that is not from malloc 0");
  assert.equal(list([ptr("p", 0, 3, "mem")])[0].target.label, "memory, maybe from malloc");
  // a block of the same address given out again is not a freed one
  const again = heapState([{ op: 1, addr: 0x900, size: 8, file: "a.c", line: 5 }, { op: 2, addr: 0x900, size: 0, file: "a.c", line: 6 }, { op: 1, addr: 0x900, size: 8, file: "a.c", line: 7 }]);
  assert.equal(list([ptr("p", 0, 3, "mem")], again)[0].target.line, 7);
});

// main: list -> A(1) -> B(2) -> back to A; t and mid -> t
const A = 0x1000, Bk = 0x2000;
const st = heapState([{ op: 1, addr: A, size: 16, file: "a.c", line: 5 }, { op: 1, addr: Bk, size: 16, file: "a.c", line: 6 }, { op: 1, addr: 0x3000, size: 4, file: "a.c", line: 9 }]);
const S = snap([
  ptr("list", 0, 4, "mem", "", 0, { to: A, own: 0x50, at: 0x50 }), ptr("mid", 0, 8, "var", "t", 7, { to: 0x60, own: 0x70, at: 0x70 }), ptr("none", 0, 9, "null", "", 0, { to: 0, own: 0x78, at: 0x78 }),
  ptr("next", -2, 0, "mem", "", 0, { to: Bk, own: A, at: A + 8 }), ptr("next", -2, 0, "mem", "", 0, { to: A, own: Bk, at: Bk + 8 }),
], {
  frames: [{ fn: "main", file: "a.c", line: 10, vars: [
    { n: "list", t: "", a: 0x50, s: 8, set: 1, rows: [{ n: "", v: "", to: A }] }, { n: "t", t: "", a: 0x60, s: 12, set: 1, rows: [{ n: "", v: "{4, 8, 15}", to: null }] },
    { n: "mid", t: "", a: 0x70, s: 8, set: 1, rows: [{ n: "", v: "", to: 0x60 }] }, { n: "none", t: "", a: 0x78, s: 8, set: 1, rows: [{ n: "", v: "", to: 0 }] }, { n: "late", t: "", a: 0x80, s: 8, set: 0, rows: [] }] }],
  objs: [{ a: A, s: 16, t: "", rows: [{ n: "v", v: "1", to: null }, { n: "next", v: "", to: Bk }] }, { a: Bk, s: 16, t: "", rows: [{ n: "v", v: "2", to: null }, { n: "next", v: "", to: A }] }],
});
test("the picture: functions left, blocks by distance, an arrow for each pointer, nothing overlaps", () => {
  const p = picture(S, pointers(S, st, []), st);
  assert.deepEqual(p.boxes.map((b) => b.title), ["main()", "16 B, line 5", "16 B, line 6"]);
  assert.deepEqual(p.boxes[0].rows.map((r) => `${r.n}=${r.v}${r.key ? "*" : ""}`), ["list=*", "t={4, 8, 15}", "mid=*", "none=NULL", "late=not set yet"]);
  assert.ok(p.boxes[1].x > p.boxes[0].x + p.boxes[0].w && p.boxes[2].x > p.boxes[1].x + p.boxes[1].w);
  assert.deepEqual(p.edges.map((e) => e.tip[2]), ["r", "l", "r", "u"]);
  assert.deepEqual(p.edges[0].tip.slice(0, 2), [p.boxes[1].x - 2, p.boxes[1].y + BOX.head / 2]);
  assert.equal(p.edges[0].key, p.edges[3].key, "both point to the same block");
  assert.equal(p.more, 1, "a block no pointer leads to");
  for (const a of p.boxes) for (const b of p.boxes) if (a !== b) assert.ok(a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y, `${a.title} over ${b.title}`);
});

test("the picture of a tree and of many blocks: no box over another, all inside the drawing", () => {
  const n = 40, addr = (i) => 0x10000 + i * 0x100, events = [], objs = [], ptrs = [ptr("root", 0, 4, "mem", "", 0, { to: addr(0), own: 0x50, at: 0x50 })];
  for (let i = 0; i < n; i++) {
    events.push({ op: 1, addr: addr(i), size: 24, file: "a.c", line: 5 });
    const kids = [2 * i + 1, 2 * i + 2].map((k) => (k < n ? addr(k) : 0));
    objs.push({ a: addr(i), s: 24, t: "", rows: [{ n: "v", v: String(i), to: null }, { n: "left", v: "", to: kids[0] }, { n: "right", v: "", to: kids[1] }] });
    kids.forEach((to, k) => ptrs.push(ptr(k ? "right" : "left", -2, 0, to ? "mem" : "null", "", 0, { to, own: addr(i), at: addr(i) + 8 + 8 * k })));
  }
  const T = snap(ptrs, { frames: [{ fn: "main", file: "a.c", line: 1, vars: [{ n: "root", t: "", a: 0x50, s: 8, set: 1, rows: [{ n: "", v: "", to: addr(0) }] }] }], objs });
  const tree = heapState(events), p = picture(T, pointers(T, tree, []), tree);
  assert.equal(p.boxes.length, n + 1);
  assert.equal(p.edges.length, n);
  assert.equal(p.boxes.flatMap((b) => b.rows).filter((r) => r.v === "NULL").length, n + 1);
  for (const [i, a] of p.boxes.entries()) {
    assert.ok(a.x >= 0 && a.y >= 0 && a.x + a.w <= p.w && a.y + a.h <= p.h);
    for (const b of p.boxes.slice(i + 1)) assert.ok(a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y, `${i}`);
  }
});
