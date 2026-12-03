// Suggestions while typing: what is asked (no engine needed), and what the real gcc in the image answers.
// In the code of these tests | is the caret.
import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { createKernel } from "unkernel";
import { GccEngine, DEFAULT_FLAGS } from "../src/engine-gcc.js";
import { EXAMPLES } from "../src/examples.js";
import { HEADERS, context, words, choose, Names, keywords } from "../src/complete.js";

const at = (code) => { const pos = code.indexOf("|"); return [code.replace("|", ""), pos]; };
const ctx = (code) => context(...at(code));

test("where nothing is suggested: comments, strings, numbers, after a number's point", () => {
  for (const code of ["// pri|", "int a; /* pri|", "/* a */ // pri|", 'printf("pri|', 'char c = \'a|', 'puts("a\\"b|', "x = 12ab|", "x = 0x1f|", "x = 3.|", "x = .|", "a..|", "#define X pri|", "#if FO|", "struct p a = { .x = 1, .|", "/*|"])
    assert.equal(ctx(code), null, code);
  for (const code of ["/* a */ pri|", 'puts("a"); pri|', "// a\npri|", "x = 1 + ab|", 'puts("a\\\\"); pri|', "'\\''; pri|", "/**/ pri|"]) assert.equal(ctx(code)?.kind, "word", code);
});

test("# lines: the word after #, and headers", () => {
  assert.deepEqual(ctx("#inc|"), { kind: "directive", from: 1, prefix: "inc" });
  assert.deepEqual(ctx("int a;\n  # |"), { kind: "directive", from: 11, prefix: "" });
  assert.deepEqual(ctx("#include <std|"), { kind: "include", quote: "<", from: 10, prefix: "std" });
  assert.deepEqual(ctx('#include "we|'), { kind: "include", quote: '"', from: 10, prefix: "we" });
  assert.equal(ctx("#include <stdio.h>|"), null);
});

test("the code above is cut at the statement, and what it leaves open is closed", () => {
  const cut = (code) => { const c = ctx(code); return [c.above, c.close.trim(), c.body]; };
  assert.deepEqual(cut("int g;\nin|"), ["int g;", "", false]);
  assert.deepEqual(cut("#include <stdio.h>\nin|"), ["#include <stdio.h>", "", false]);          // a # line is not part of a statement
  assert.deepEqual(cut("int main(void) { int a; a = b|"), ["int main(void) { int a;", "}", true]);
  assert.deepEqual(cut("int f(void) { while (1) { if (x) { y(a|"), ["int f(void) { while (1) { if (x) {", "}}}", true]);
  assert.deepEqual(cut("int f(void) { for (int i = 0; i|"), ["int f(void) { for (int i = 0;;)", "}", true]);
  assert.deepEqual(cut("int f(void) { for (int i = 0; i < 3; i|"), ["int f(void) { for (int i = 0; i < 3;)", "}", true]);
  assert.deepEqual(cut("int f(void) { for (int i = 0, n = i|"), ["int f(void) { for (int i = 0;;)", "}", true]);
  assert.deepEqual(cut("int f(void) { for (int i = 0; i < 3; i++) s += a[i|"), ["int f(void) { for (int i = 0; i < 3; i++)", "}", true]);      // the loop without braces
  assert.deepEqual(cut("int f(void) { if (x) y = z|"), ["int f(void) { if (x)", "}", true]);
  assert.deepEqual(cut("int f(void) { int a = 1, b = a|"), ["int f(void) { int a = 1;", "}", true]);
  assert.deepEqual(cut("int f(void) { int a = 1, b[] = { 1, a|"), ["int f(void) { int a = 1;", "}", true]);
  assert.deepEqual(cut("int t[] = { 1, 2 };\nin|"), ["int t[] = { 1, 2 };", "", false]);
  assert.deepEqual(cut("typedef struct { int a; } T;\nstruct s { T|"), ["typedef struct { int a; } T;", "", false]);
  assert.deepEqual(cut("int f(void) { g((struct p){ 1, a|"), ["int f(void) {", "}", true]);
  assert.deepEqual(cut("int f(void) { puts(\"x\"; y = z|"), ["int f(void) { puts(\"x\";", "}", true]);          // a bracket left open
  assert.deepEqual(cut("#ifdef A\nint a;\nin|"), ["#ifdef A\nint a;", "#endif", false]);
  assert.deepEqual(cut("#ifdef A\nint a;\n#endif\nin|"), ["#ifdef A\nint a;\n#endif", "", false]);
  assert.deepEqual(cut("int f(void) { char *s = \"{{(\"; s|"), ["int f(void) { char *s = \"{{(\";", "}", true]);
});

test("members: what stands before the point or the arrow", () => {
  const ex = (code) => { const c = ctx(code); return c && [c.expr, c.op, c.prefix]; };
  assert.deepEqual(ex("p->|"), ["p", "->", ""]);
  assert.deepEqual(ex("p -> na|"), ["p", "->", "na"]);
  assert.deepEqual(ex("a = b.c|"), ["b", ".", "c"]);
  assert.deepEqual(ex("list[i + 1].next->na|"), ["list[i + 1].next", "->", "na"]);
  assert.deepEqual(ex("get(a, b(c))[2].|"), ["get(a, b(c))[2]", ".", ""]);
  assert.deepEqual(ex("return (*p).|"), ["(*p)", ".", ""]);
  assert.deepEqual(ex("if (a.x > b.|"), ["b", ".", ""]);
  assert.deepEqual(ex("p // a\n  ->|"), ["p", "->", ""]);
  assert.deepEqual(ex("list1.|"), ["list1", ".", ""]);
  assert.deepEqual([ctx("struct no|").kind, ctx("struct no|").word], ["tag", "struct"]);
});

test("the names asked about: above the caret the nearest first, then the other files; not the one being typed", () => {
  const files = [{ name: "a.c", text: "#define MAX 3\nint one; int two; // three\nchar *s = \"four\"; fiv" }, { name: "b.h", text: "int six(int seven);" }];
  assert.deepEqual(words(files, "a.c", files[0].text.length), ["s", "two", "one", "MAX", "define", "six", "seven"]);
});

test("the order of the list: the same letters first, then the nearer groups, then the alphabet; a finished word has none", () => {
  const groups = [new Map([["count", { type: "int" }], ["Color", { what: "type" }]]), new Map([["cos", { type: "double (double)" }], ["count", { type: "other" }]]), keywords];
  assert.deepEqual(choose("co", groups).map((x) => [x.name, x.hint]), [["count", "int"], ["cos", "double (double)"], ["const", "keyword"], ["continue", "keyword"], ["Color", "type"]]);
  assert.deepEqual(choose("do", [new Map([["dog", {}]]), keywords]).map((x) => x.name), ["do", "dog", "double"]);
  assert.deepEqual(choose("printf", [new Map([["printf", {}]])]), []);
  assert.deepEqual(choose("", [new Map([["x", {}]])]).map((x) => x.name), ["x"]);
});

// ---------- the real gcc ----------
const image = fileURLToPath(new URL("../out/cc.erofs", import.meta.url));
let vm, eng, names, asked = 0;
before(async () => {
  if (!existsSync(image)) throw new Error("out/cc.erofs is missing: run `npm run get-image`");
  vm = await createKernel({ distro: image, memoryMiB: 512 });
  eng = new GccEngine(vm, {});
});
after(async () => {
  vm?.write("poweroff\n");
  await Promise.race([vm?.exited, new Promise((r) => setTimeout(r, 5000))]);
  setTimeout(() => process.exit(process.exitCode || 0), 200).unref();
});
/** what is suggested at | in the first file: { own, header } as objects name -> type or what */
async function suggest(code, { others = [], flags = DEFAULT_FLAGS } = {}) {
  const [text, pos] = at(code), files = [{ name: "main.c", text }, ...others];
  names = new Names((t, pre) => { asked++; return eng.check(files, "main.c", t, flags, pre); });
  const c = context(text, pos), r = await names.at(c, files, "main.c", flags);
  const plain = (m) => Object.fromEntries([...m].map(([n, d]) => [n, d.type ?? d.what]));
  return r && { own: plain(r.found), header: plain(r.header) };
}
const TOP = `#include <stdio.h>
#include <string.h>
#define MAX_ITEMS 20
typedef struct node { int value; char name[20]; unsigned bit : 3; struct node *next; } Node;
union mix { int i; float f; };
enum color { RED, GREEN };
static int total;
int add(int a, int b) { int hidden = a; return hidden + b; }
int (*op)(int, int) = add;
`;

test("names in scope with their types; the ones of closed blocks and other functions are not offered", async () => {
  const r = await suggest(TOP + "int main(void)\n{\n    Node *head = NULL, list[MAX_ITEMS];\n    double grid[2][3];\n    for (int gone = 0; gone < 3; gone++) { int inside = 1; }\n    for (int j = 0; j < 3; j++) {\n        int deep = j;\n        |\n        int later;\n    }\n}\n");
  for (const n of ["gone", "inside", "hidden", "a", "later", "value", "color", "node"]) assert.ok(!(n in r.own), n);
  const want = { head: "Node *", list: "Node [20]", grid: "double [2][3]", j: "int", deep: "int", total: "int", add: "int (int, int)", op: "int (*)(int, int)", RED: "int", MAX_ITEMS: "int", Node: "type", main: "int (void)" };
  for (const [n, t] of Object.entries(want)) assert.equal(r.own[n], t, n);
  assert.equal(r.header.printf, "int (const char *, ...)");
  assert.equal(r.header.strlen, "size_t (const char *)");
  assert.equal(r.header.FILE, "type");
  assert.equal(r.header.stdin, "FILE * const");
  assert.equal(r.header.EOF, "(-1)");
  assert.ok(!("sqrt" in r.header) && !Object.keys(r.header).some((n) => n.startsWith("_")), "math.h is not included");
});

test("a mistake above the caret does not hide what is right", async () => {
  const r = await suggest(TOP + "int main(void)\n{\n    int count = 0\n    char *text = \"x\";\n    nonsense here;\n    x = ;\n    Node n;\n    |");
  assert.equal(r.own.count, "int");
  assert.equal(r.own.n, "Node");
  assert.equal(r.own.total, "int");
  assert.equal(await suggest("int main(void) { int count; foo(; |"), null);          // only an open bracket does: gcc reads on for its end
});

test("loop heads, a loop without braces, several variables in one line", async () => {
  assert.equal((await suggest("int main(void) { for (int idx = 0; id|")).own.idx, "int");
  assert.equal((await suggest("int main(void) { int t[3]; for (int idx = 0; idx < 3; idx++) t[id|")).own.idx, "int");
  assert.equal((await suggest("int main(void) { int first = 1, second = fi|")).own.first, "int");
});

test("members: of a variable, through pointers and calls, of a union, of a structure in the system's headers", async () => {
  const main = TOP + "#include <time.h>\nNode *find(int k) { return 0; }\nint main(void)\n{\n    Node *head, list[3]; union mix m; struct tm *when; int plain;\n    ";
  const node = { value: "int", name: "char [20]", bit: "unsigned char:3", next: "struct node *" };
  for (const e of ["head->", "list[1].", "head->next->next->", "(*head).", "find(2)->", "list[head->value]."]) {
    const own = (await suggest(main + e + "|")).own;
    assert.deepEqual(Object.keys(own).sort(), Object.keys(node).sort(), e);
    for (const k of ["value", "name", "next"]) assert.equal(own[k], node[k], e + k);
  }
  assert.deepEqual((await suggest(main + "m.|")).own, { f: "float", i: "int" });
  assert.equal((await suggest(main + "when->tm_|")).own.tm_hour, "int");
  assert.deepEqual((await suggest(main + "plain.|")).own, {});
});

test("after struct, union, enum: the tags of that kind", async () => {
  assert.deepEqual((await suggest(TOP + "int main(void) { struct |")).own, { node: "struct" });
  assert.deepEqual((await suggest(TOP + "int main(void) { enum |")).own, { color: "enum" });
});

test("the project's own header, a header that is not here, the gcc options, another standard", async () => {
  const week = EXAMPLES.find((e) => e.id === "bug").files, main = week.find((f) => f.name === "main.c");
  const r = await suggest(main.text.replace(/return 0;/, "|"), { others: week.filter((f) => f !== main) });
  assert.ok("coldest" in r.own, Object.keys(r.own).join());
  const gone = await suggest("#include <conio.h>\n#include <stdio.h>\nint main(void) { int count; |");
  assert.equal(gone.own.count, "int");
  assert.ok("printf" in gone.header);
  assert.equal((await suggest("int main(void) { int count; |", { flags: "-Wall -Werror -Wfatal-errors -std=c23 -fmax-errors=1" })).own.count, "int");
  assert.equal((await suggest("#ifdef FROM_OPTIONS\nint chosen;\n#endif\nint main(void) { |", { flags: "-DFROM_OPTIONS" })).own.chosen, "int");
  assert.equal(await suggest("#if 0\nint main(void) { int count; |"), null);          // gcc does not read that part
});

test("the same place is asked once, and a check leaves the project of a Build alone", async () => {
  const files = [{ name: "main.c", text: "int main(void) { int count = 0; return cou" }, { name: "x.h", text: "int x;" }];
  names = new Names((t, pre) => { asked++; return eng.check(files, "main.c", t, DEFAULT_FLAGS, pre); });
  const look = (text) => names.at(context(text, text.length), [{ name: "main.c", text }, files[1]], "main.c", DEFAULT_FLAGS);
  asked = 0;
  const r = await look(files[0].text), n = asked;
  assert.equal(r.found.get("count").type, "int");
  await look(files[0].text.slice(0, -1));
  assert.equal(asked, n, "the same statement is not asked about again");
  const good = [{ name: "main.c", text: "#include <stdio.h>\n#include \"x.h\"\nint main(void) { printf(\"%d\", N); return 0; }" }, { name: "x.h", text: "#define N 7\n" }];
  const [b] = await Promise.all([eng.build(good), eng.check([good[0], { name: "x.h", text: "#error old" }], "main.c", good[0].text)]);
  assert.equal(b.ok, true, b.log);
});

test("every header that is offered exists, and a check is quick", async () => {
  const r = await eng.check([], "main.c", HEADERS.map((h) => `#if !__has_include(<${h}>)\nmissing ${h}\n#endif`).join("\n"), DEFAULT_FLAGS, true);
  assert.deepEqual(r.out.match(/^missing .*/gm) || [], []);
  const t = performance.now();
  const s = await suggest(TOP + "int main(void) { int count; |");
  console.log(`one question with the headers: ${Math.round(performance.now() - t)} ms, ${Object.keys(s.header).length} header names`);
});
