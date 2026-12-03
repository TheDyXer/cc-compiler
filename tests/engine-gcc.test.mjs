// The gcc engine against the real image (out/cc.erofs), in Node. Needs `node image/build.mjs` first.
// Reference points: tests/ref and tests/proj hold what real GCC 13 on Windows prints for the same programs,
// and the stepping test compares the engine with gdb's own command line in the same guest.
// The project with several files is the site's own "Find the bug" example (main.c, week.c, week.h).
import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { createKernel } from "unkernel";
import { GccEngine, PROJECT, parseDiagnostics } from "../src/engine-gcc.js";
import { EXAMPLES } from "../src/examples.js";
import { heapState, perLine, checkLost, NO_LOST } from "../src/heap.js";
import { pointers } from "../src/pointers.js";

const here = fileURLToPath(new URL("./", import.meta.url));
const image = here + "../out/cc.erofs";
const read = (p) => readFileSync(here + p, "utf8").replace(/\r\n/g, "\n");
const week = EXAMPLES.find((e) => e.id === "bug").files;

let vm, eng, out, states, waiters;
const next = (want, ms = 20000) => {                 // the next state the engine reports that is one of `want`
  const hit = states.find((s) => want.includes(s.state));
  if (hit) { states = states.slice(states.indexOf(hit) + 1); return Promise.resolve(hit); }
  return new Promise((ok, bad) => {
    const timer = setTimeout(() => bad(new Error(`no ${want} state within ${ms} ms; console so far: ${JSON.stringify(out.slice(-300))}`)), ms);
    waiters.push((s) => { if (!want.includes(s.state)) return false; clearTimeout(timer); states = []; ok(s); return true; });
  });
};
const reset = () => { out = ""; states = []; waiters = []; };
const text = () => out.replace(/\r\n/g, "\n");

before(async () => {
  if (!existsSync(image)) throw new Error("out/cc.erofs is missing: run `npm run get-image`");
  vm = await createKernel({ distro: image, memoryMiB: 512 });
  reset();
  eng = new GccEngine(vm, {
    output: (t) => { out += t; },
    state: (s) => { const w = waiters.findIndex((f) => f(s)); if (w >= 0) waiters.splice(w, 1); else states.push(s); },
  });
});
after(async () => {
  await eng?.stop();
  vm?.write("poweroff\n");
  await Promise.race([vm?.exited, new Promise((r) => setTimeout(r, 5000))]);
  setTimeout(() => process.exit(process.exitCode || 0), 200).unref();
});

test("build and run: a project of three files prints what real GCC's build prints", async () => {
  reset();
  const b = await eng.build(week);
  assert.equal(b.ok, true, b.log);
  assert.deepEqual(b.diags, []);
  await eng.start("run");
  const end = await next(["exited", "error"]);
  assert.deepEqual(end, { state: "exited", code: +read("proj/bug.code") });
  assert.equal(text(), read("proj/bug.out"));
});

// what MinGW's GCC 13 prints for the same programs; typed input is echoed by the terminal
const EXAMPLE_OUT = {
  hello: "Hello, world!\n1 squared is 1\n2 squared is 4\n3 squared is 9\n4 squared is 16\n5 squared is 25\n",
  input: /Average: 2\.00\n$/,
  menu: /2 \+ 3 = 5\n[\s\S]*Nothing can be divided by zero\.\n[\s\S]*There is no choice 9\.\n[\s\S]*Bye!\n$/,
  primes: "2 3 5 7 11 13 17 19 23 29 31 37 41 43 47 \n15 prime numbers up to 50\n",
  sort: " 42  7 19  3 25 11\n  7 19  3 25 11 42\n  7  3 19 11 25 42\n  3  7 11 19 25 42\n  3  7 11 19 25 42\n  3  7 11 19 25 42\n",
  text: /14 letters, 6 of them vowels\nPalindrome: yes\n$/,
  matrix: "   3   8   1   6  | 18\n   5   2   9   4  | 20\n   7   0   2   8  | 17\n----------------\n  15  10  12  18\n",
  guess: /Correct! You needed \d+ tries\.\n$/,
  swap: "inside swap_copies: a = 2, b = 1\nafter swap_copies:  x = 1, y = 2\nafter swap:         x = 2, y = 1\n",
  hanoi: "disc 1: A -> C\ndisc 2: A -> B\ndisc 1: C -> B\ndisc 3: A -> C\ndisc 1: B -> A\ndisc 2: B -> C\ndisc 1: A -> C\n7 moves\n",
  table: "city         people    per km2\nOakport      125000     1562.5\nMillford      48000     1523.8\nRedhill       48000     2000.0\nAshby          9000      750.0\n",
  list: "coffee    890\nmilk      150\nbread     120\ntotal    1160\n",
  grow: "room for 2 numbers\nroom for 4 numbers\nroom for 8 numbers\nroom for 16 numbers\n1 4 9 16 25 36 49 64 81 100 \n",
  tree: "20 30 40 50 60 65 70 80 \nheight 4\n",
  file: "read back: line 1\nread back: line 2\nread back: line 3\n3 lines\n",
  bug: "Warmest: 24\nColdest: 14\nAverage: 17.00\n",
  leak: "<<<hello>>>\n",
};
const EXAMPLE_IN = { input: "Ann\n2\n1.5\n2.5\n", menu: "1\n2 3\n4\n1 0\n9\n1 1\n0\n", text: "Never odd or even!\n", guess: Array.from({ length: 100 }, (_, i) => `${i + 1}\n`).join("") };

test("every example builds without a word and prints what it should; the planted bugs are there", async () => {
  for (const x of EXAMPLES) {
    reset();
    const b = await eng.build(x.files);
    assert.deepEqual([b.ok, b.diags], [true, []], x.id);
    await eng.start("run");
    if (EXAMPLE_IN[x.id]) await eng.input(EXAMPLE_IN[x.id]);
    if (x.id === "endless") {
      await assert.rejects(next(["exited", "error"], 2000));
      assert.equal(text(), "Adding...\n");
      await eng.stop();
      continue;
    }
    const end = await next(["exited", "error"]);
    if (x.id === "crash") { assert.equal(end.signal, "SIGSEGV"); assert.equal(text(), "Anna is 17\n"); continue; }
    assert.deepEqual(end, { state: "exited", code: 0 }, x.id);
    if (EXAMPLE_OUT[x.id] instanceof RegExp) assert.match(text(), EXAMPLE_OUT[x.id], x.id);
    else assert.equal(text(), EXAMPLE_OUT[x.id], x.id);
  }
  // in Resources: the first two strings are left, the others give back everything
  for (const [id, left] of [["leak", [8, 10]], ["list", []], ["grow", []], ["tree", []]]) {
    const r = await tracked(EXAMPLES.find((x) => x.id === id).files);
    assert.deepEqual([...heapState(r.heap.events).blocks].filter((x) => !x.freed).map((x) => x.size), left, id);
  }
});

test("build errors and warnings come with file, line and kind", async () => {
  const b = await eng.build([{ name: "main.c", text: '#include <stdio.h>\n#include "x.h"\nint main(void)\n{\n    int unused;\n    printf("%d\\n", twice(2))\n    return 0;\n}\n' }, { name: "x.h", text: "int twice(int v);\n" }]);
  assert.equal(b.ok, false);
  const errors = b.diags.filter((d) => d.sev === "error"), warnings = b.diags.filter((d) => d.sev === "warning");
  assert.deepEqual(errors.map((d) => [d.file, d.line]), [["main.c", 6]]);
  assert.match(errors[0].msg, /expected ';' before 'return'/);
  assert.ok(warnings.some((d) => d.file === "main.c" && d.line === 5 && /unused variable/.test(d.msg)), JSON.stringify(b.diags));
  assert.match(b.log, /^\$ gcc -g /);
});

test("a linker error names the file and line that use the missing function", async () => {
  const b = await eng.build([{ name: "main.c", text: "int twice(int v);\nint main(void)\n{\n    return twice(2);\n}\n" }]);
  assert.equal(b.ok, false);
  const e = b.diags.find((d) => /undefined reference to `twice'/.test(d.msg));
  assert.ok(e, b.log);
  assert.deepEqual([e.file, e.line, e.sev], ["main.c", 4, "error"]);
});

test("a missing header is one clear error; no .c file is another", async () => {
  const b = await eng.build([{ name: "main.c", text: '#include "nope.h"\nint main(void) { return 0; }\n' }]);
  assert.deepEqual(b.diags.filter((d) => d.sev === "error").map((d) => [d.file, d.line]), [["main.c", 1]]);
  assert.match(b.diags[0].msg, /nope\.h: No such file or directory/);
  const none = await eng.build([{ name: "only.h", text: "int x;\n" }]);
  assert.equal(none.ok, false);
  assert.match(none.diags[0].msg, /no \.c file/);
});

test("parseDiagnostics keeps a failure without a known shape", () => {
  assert.deepEqual(parseDiagnostics("gcc: fatal error: cannot execute 'cc1': No such file\ncompilation terminated.\n", true).map((d) => d.msg), ["cannot execute 'cc1': No such file"]);
  assert.equal(parseDiagnostics("something odd\n", true)[0].msg, "something odd");
  assert.deepEqual(parseDiagnostics("", false), []);
});

test("keyboard input reaches scanf, and the exit code comes back", async () => {
  reset();
  const b = await eng.build([{ name: "main.c", text: '#include <stdio.h>\nint main(void)\n{\n    int a, b;\n    printf("Two numbers: ");\n    if (scanf("%d %d", &a, &b) != 2) return 9;\n    printf("sum = %d\\n", a + b);\n    return 3;\n}\n' }]);
  assert.equal(b.ok, true, b.log);
  await eng.start("run");
  await next(["running"]);
  for (let i = 0; i < 100 && !out.includes("Two numbers: "); i++) await new Promise((r) => setTimeout(r, 20));
  assert.equal(text(), "Two numbers: ", "the prompt shows before the program reads (line-buffered terminal)");
  eng.input("3 4\n");
  assert.deepEqual(await next(["exited", "error"]), { state: "exited", code: 3 });
  assert.equal(text(), "Two numbers: 3 4\nsum = 7\n");       // the terminal echoes what was typed
  reset();
  await eng.start("run");
  await next(["running"]);
  eng.eof();                                                    // Ctrl+D: scanf fails, the program returns 9
  assert.deepEqual(await next(["exited", "error"]), { state: "exited", code: 9 });
});

test("a crash without the debugger says which signal", async () => {
  reset();
  const b = await eng.build([{ name: "main.c", text: "int main(void)\n{\n    int *p = 0;\n    *p = 1;\n    return 0;\n}\n" }]);
  assert.equal(b.ok, true, b.log);
  await eng.start("run");
  const end = await next(["exited", "error"]);
  assert.deepEqual(end, { state: "error", signal: "SIGSEGV", msg: "Segmentation fault", debug: false });
});

test("debug: breakpoint, variables, call stack, step in, step out, watches, second breakpoint, exit", async () => {
  reset();
  assert.equal((await eng.build(week)).ok, true);
  await eng.start("continue", [{ file: "week.c", line: 5 }, { file: "week.c", line: 42 }]);
  let s = await next(["paused", "exited", "error"]);
  assert.deepEqual([s.state, s.file, s.line, s.fn, s.reason, s.frame], ["paused", "week.c", 5, "warmest", "breakpoint", 0]);
  const stack = await eng.stack();
  assert.match(stack[0].args, /^t=0x[0-9a-f]+, n=7$/);
  assert.deepEqual(stack.map((f) => [f.fn, f.file, f.line]), [["warmest", "week.c", 5], ["main", "main.c", 13]]);
  assert.equal(stack[1].args, "");
  let v = await eng.vars(0);
  assert.deepEqual(v.args.map((n) => n.name), ["t", "n"]);
  assert.equal(v.args[1].value, "7");
  assert.deepEqual(v.locals.map((n) => n.name), ["best"]);       // i belongs to the loop, which has not begun
  // the caller's frame: arrays come with their elements
  v = await eng.vars(1);
  const temps = v.locals.find((n) => n.name === "temps");
  assert.equal(temps.type, "int [7]");
  assert.deepEqual(temps.kids.map((k) => [k.name, k.value]), [["0", "14"], ["1", "17"], ["2", "21"], ["3", "24"], ["4", "19"], ["5", "11"], ["6", "17"]]);
  assert.equal(temps.value, "");
  assert.equal(temps.st, false);

  assert.deepEqual(await eng.watch("n * 2"), { name: "n * 2", type: "int", value: "14" });
  assert.match((await eng.watch("nosuch")).error, /^No symbol "nosuch" in current context\.$/);
  assert.deepEqual((await eng.watch("temps[1]", 1)).value, "17", "a watch is read in the frame that is picked");

  await eng.resume("out");
  s = await next(["paused"]);
  assert.deepEqual([s.file, s.line, s.fn], ["main.c", 13, "main"]);
  assert.deepEqual(s.returned, { fn: "warmest", value: "24" });
  await eng.resume("next");
  s = await next(["paused"]);
  assert.equal(s.line, 14);
  await eng.resume("step");
  s = await next(["paused"]);
  assert.deepEqual([s.file, s.line, s.fn, s.reason], ["week.c", 20, "coldest", "step"]);

  // only the second breakpoint is left; the program runs on to it
  await eng.setBreakpoints([{ file: "week.c", line: 42 }]);
  await eng.resume("continue");
  s = await next(["paused", "exited"]);
  assert.deepEqual([s.file, s.line, s.fn, s.reason], ["week.c", 42, "average", "breakpoint"]);
  v = await eng.vars(0);
  const t = v.args.find((n) => n.name === "t");
  assert.match(t.value, /^0x[0-9a-f]+$/);
  assert.deepEqual(t.kids.map((k) => [k.name, k.value]), [["*t", "14"]]);      // a pointer shows what it points to
  assert.equal(v.locals.find((n) => n.name === "sum").value, "123");

  await eng.resume("continue");
  assert.deepEqual(await next(["exited", "error"]), { state: "exited", code: 0 });
  assert.equal(text(), read("proj/bug.out"), "everything the program printed arrived, and gdb's own line did not");
  assert.deepEqual(await eng.stack(), []);
});

test("debug from the first line: Next walks main, struct and string values read well", async () => {
  reset();
  const src = '#include <stdio.h>\nstruct point { int x; double y; };\nint main(void)\n{\n    struct point p = { 3, 1.5 };\n    char name[8] = "Zed";\n    const char *msg = "hi";\n    printf("%d %s %s\\n", p.x, name, msg);\n    return 0;\n}\n';
  assert.equal((await eng.build([{ name: "main.c", text: src }])).ok, true);
  await eng.start("step");
  let s = await next(["paused"]);
  // gdb puts the start of this main on its "{" line (code that guards the arrays belongs to it): 4, not 5
  assert.deepEqual([s.file, s.fn, s.reason], ["main.c", "main", "step"]);
  const seen = [s.line];
  while (s.line !== 8 && seen.length < 8) { await eng.resume("next"); s = await next(["paused"]); seen.push(s.line); }
  assert.deepEqual(seen.slice(-4), [5, 6, 7, 8], `lines visited: ${seen}`);
  const v = await eng.vars(0);
  const p = v.locals.find((n) => n.name === "p");
  assert.deepEqual([p.type, p.value, p.st], ["struct point", "", true]);
  assert.deepEqual(p.kids.map((k) => [k.name, k.value]), [["x", "3"], ["y", "1.5"]]);
  assert.equal(v.locals.find((n) => n.name === "name").value, '"Zed\\000\\000\\000\\000"');
  assert.match(v.locals.find((n) => n.name === "msg").value, /^0x[0-9a-f]+ "hi"$/);
  // stepping past the end of main lets the program finish, as gdb's own "next" does
  for (let i = 0; i < 6 && s.state === "paused"; i++) { await eng.resume("next"); s = await next(["paused", "exited"]); }
  assert.deepEqual(s, { state: "exited", code: 0 });
  assert.equal(text(), "3 Zed hi\n");
});

test("debug: big arrays, in every place one can be, show their first 100 parts and do not hold up a stop", async () => {
  reset();
  const b = await eng.build([{ name: "main.c", text: `typedef int big[300000];
struct s { int x; int t[300000]; union { short u[150]; char c; }; };
static int other[300000];
int f(int n)
{
    int a[300000], vla[n];
    big td;
    char c[60000] = "hello";
    struct s in;
    int (*pa)[300000] = &other;
    int small[100];
    a[0] = 1; a[99] = 2; vla[1] = 3; td[2] = 4; in.t[3] = 5; in.u[4] = 6; other[5] = 7; small[99] = 8;
    return a[0] + vla[1] + td[2] + c[0] + in.t[3] + in.u[4] + (*pa)[5] + small[99];
}
int main(void) { return f(300000); }
` }]);
  assert.equal(b.ok, true, b.log);
  await eng.start("continue", [{ file: "main.c", line: 13 }]);
  await next(["paused"]);
  const t0 = performance.now();
  const at = Object.fromEntries((await eng.vars(0)).locals.map((n) => [n.name, n])), ms = performance.now() - t0;
  const w = await eng.watch("*pa", 0);
  await eng.stop();
  const part = (n, name) => n.kids.find((k) => k.name === name);
  assert.ok(ms < 8000, `the values took ${Math.round(ms)} ms`);      // 300,000 parts one by one: over 10 s for each of these
  const u = at.in.kids.flatMap((k) => k.kids || []).find((k) => k.name === "u");
  for (const [n, i, value, type, more] of [[at.a, 0, "1", "int [300000]", 299900], [at.a, 99, "2", "int [300000]", 299900], [at.vla, 1, "3", "int [300000]", 299900], [at.td, 2, "4", "big", 299900],
    [part(at.in, "t"), 3, "5", "int [300000]", 299900], [u, 4, "6", "short [150]", 50], [at.pa.kids[0], 5, "7", "int [300000]", 299900], [w, 5, "7", "int [300000]", 299900], [at.c, 1, "101 'e'", "char [60000]", 59900]]) {
    assert.deepEqual([n.type, n.kids.length, n.kids[i].name, n.kids[i].value, n.kids[100].value], [type, 101, String(i), value, `${more} more`]);
  }
  assert.deepEqual([at.small.kids.length, at.small.kids[99].value], [100, "8"]);
  assert.match(at.c.value, /^"hello"/);
});

test("debug: a watch that changes something does it once per look, also when it is a big array", async () => {
  reset();
  const b = await eng.build([{ name: "main.c", text: `struct s { int t[150]; } one[9], *p = one;
int calls;
struct s *get(void) { calls++; return one; }
int main(void)
{
    return get()->t[0];
}
` }]);
  assert.equal(b.ok, true, b.log);
  await eng.start("continue", [{ file: "main.c", line: 6 }]);
  await next(["paused"]);
  for (const text of ["get()->t", "(get)()->t", "(p++)->t", "(p += 1)->t", "(p = p + 1)->t"]) assert.equal((await eng.watch(text)).kids.length, 101, text);
  const at = [await eng.watch("calls"), await eng.watch("p - one")].map((n) => n.value);
  await eng.stop();
  assert.deepEqual(at, ["2", "3"]);
});

test("debug: a crash stops on its line with the variables still readable", async () => {
  reset();
  assert.equal((await eng.build([{ name: "main.c", text: "int fill(int *p, int n)\n{\n    p[n] = 7;\n    return n;\n}\nint main(void)\n{\n    return fill(0, 2);\n}\n" }])).ok, true);
  await eng.start("continue", []);
  const s = await next(["paused", "exited", "error"]);
  assert.deepEqual([s.state, s.debug, s.signal, s.msg, s.file, s.line, s.fn], ["error", true, "SIGSEGV", "Segmentation fault", "main.c", 3, "fill"]);
  assert.deepEqual((await eng.vars(0)).args.map((n) => [n.name, n.value]), [["p", "0x0"], ["n", "2"]]);
  assert.deepEqual((await eng.stack()).map((f) => f.fn), ["fill", "main"]);
  await eng.stop();
  assert.equal(eng.state, "idle");
});

// Endless recursion ends when the stack (8 MB here) is full, some 130,000 calls deep: listing all of them took gdb minutes
const ENDLESS = [{ name: "main.c", text: '#include <stdio.h>\n#include <stdlib.h>\nint f(int n)\n{\n    int a[4];\n    a[0] = n;\n    return f(n + 1) + a[0];\n}\nint main(void)\n{\n    char *m = malloc(10);\n    printf("%d\\n", f(0) + m[0]);\n    return 0;\n}\n' }];
test("debug: endless recursion stops at its crash in seconds; the newest 200 calls are listed and the list says there are more", async () => {
  for (const track of [false, true]) {          // the second session has the first one's gdb: the limit holds there too
    reset();
    assert.equal((await eng.build(ENDLESS, undefined, track)).ok, true);
    const t = Date.now();
    await eng.start("continue", []);
    const s = await next(["paused", "exited", "error"], 30000);
    assert.deepEqual([s.state, s.debug, s.signal, s.file, s.line, s.fn], ["error", true, "SIGSEGV", "main.c", 4, "f"]);      // its start: the call finds no room
    const [st, v, lk, h] = [await eng.stack(), await eng.vars(1), await eng.look(), await eng.heap()];
    assert.ok(Date.now() - t < 15000, `${Date.now() - t} ms`);
    assert.equal(st.length, 201);
    assert.ok(st.slice(1, 200).every((f) => f.fn === "f" && f.file === "main.c" && f.line === 7), JSON.stringify(st.slice(195)));
    assert.deepEqual(st[200], { more: true });
    assert.ok(+v.args[0].value > 100000, `n = ${v.args[0].value}`);
    assert.deepEqual([lk.frames.length, lk.frames.every((f) => f.fn === "f")], [64, true]);
    if (track) assert.deepEqual([h.events.length, h.lost, h.stack], [1, null, null], "the blocks no pointer reaches are not looked for: main is out of reach");
    else assert.equal(h, null);
    await eng.stop();
  }
});

test("debug: a breakpoint set while the program waits for input is hit; Pause shows where it waits", async () => {
  reset();
  const src = '#include <stdio.h>\nint main(void)\n{\n    int n = 0;\n    scanf("%d", &n);\n    n = n * 2;\n    printf("%d\\n", n);\n    return 0;\n}\n';
  assert.equal((await eng.build([{ name: "main.c", text: src }])).ok, true);
  await eng.start("continue", []);
  await next(["running"]);
  await new Promise((r) => setTimeout(r, 300));          // now it sits in scanf
  await eng.setBreakpoints([{ file: "main.c", line: 7 }]);
  assert.equal(eng.state, "running", "placing the breakpoint is not a stop the page sees");
  await eng.pause();
  let s = await next(["paused"]);
  assert.deepEqual([s.reason, s.file, s.line, s.fn], ["pause", "main.c", 5, "main"]);
  assert.ok(s.frame > 0, "the top frames are inside the C library");
  await eng.resume("continue");
  await next(["running"]);
  eng.input("21\n");
  s = await next(["paused", "exited"]);
  assert.deepEqual([s.state, s.line, s.reason], ["paused", 7, "breakpoint"]);
  assert.equal((await eng.vars(0)).locals[0].value, "42");
  await eng.resume("out");                                 // gdb refuses to step out of main: we stay put and say why
  s = await next(["paused"]);
  assert.equal(s.line, 7);
  assert.match(s.note, /outermost/);
  await eng.resume("continue");
  assert.deepEqual(await next(["exited"]), { state: "exited", code: 0 });
  assert.equal(text(), "21\n42\n");
});

test("reference: the engine's Step into visits the lines gdb's own `step` visits", async () => {
  reset();
  assert.equal((await eng.build(week)).ok, true);
  const N = 50;                                             // the whole program is about 59 stops; past its end gdb has nothing to print
  // gdb itself, driven from its command line in the same guest
  const args = ["-q", "-nx", "-batch", "-ex", "break main", "-ex", "run", ...Array(N).fill(["-ex", "step"]).flat(), "/tmp/prog"];
  const cli = (await vm.exec("gdb", args, { cwd: PROJECT })).stdout.split("\n");
  // a stop prints either "func (args) at file:line" then "line<TAB>source", or only "line<TAB>source"
  const want = cli.map((l) => /^(\d+)\t/.exec(l)).filter(Boolean).map((m) => +m[1]);
  assert.ok(want.length >= N, `gdb printed ${want.length} stops`);
  await eng.start("step");
  const got = [(await next(["paused"])).line];
  for (let i = 0; i < N; i++) { await eng.resume("step"); got.push((await next(["paused"])).line); }
  await eng.stop();
  assert.deepEqual(got, want.slice(0, got.length));
});

// Where this guest (arm64 Linux, musl libc) rightly prints something else than the reference (x86 Windows, MinGW).
// [line of the reference, line here, why]. The site's Help lists the same four.
const PLATFORM = {
  t03_floats: [["1000.0 0.3", "1000.0 0.2", "printf(\"%.1f\", 0.25): an exact half goes to the even digit here, away from zero in MinGW's printf"]],
  t13_convert: [["2 4 4", "2 8 4", "sizeof(long) is 8 on 64-bit Linux and 4 on Windows"]],
  t16_misc: [["75 0 69 56 83 32767", "60 39 38 40 48 2147483647", "rand() and RAND_MAX belong to the C library"]],
  t19_order: [
    ["<1><2><3> 3 2 1", "<1><2><3> 1 2 3", "C leaves the order of evaluating function arguments open: arm64 gcc goes left to right, x86 gcc right to left"],
    ["<4><5> 54", "<4><5> 45", "the same, for two(next(), next())"],
  ],
};

// The heap tracker, on a program counted by hand: three files, a list, realloc, recursion, a string whose pointer is
// dropped, and a double free that ends it. A node is 16 bytes here (int, padding, pointer).
const HEAP_PROJECT = [
  { name: "list.h", text: "struct node { int v; struct node *next; };\nstruct node *push(struct node *h, int v);\n" },
  { name: "list.c", text: '#include <stdlib.h>\n#include "list.h"\nstruct node *push(struct node *h, int v)\n{\n    struct node *n = malloc(sizeof *n);\n    n->v = v; n->next = h;\n    return n;\n}\n' },
  { name: "main.c", text: [
    "#include <stdio.h>", "#include <stdlib.h>", "#include <string.h>", '#include "list.h"', "int depth(int k)", "{",
    "    char *p = malloc(8);", "    int r = k ? depth(k - 1) : 0;", "    free(p);", "    return r + 1;", "}", "int main(void)", "{",
    "    struct node *list = NULL;", "    for (int i = 0; i < 3; i++)", "        list = push(list, i);", "    int *a = malloc(4 * sizeof *a);",
    "    a = realloc(a, 40 * sizeof *a);", '    char *s = strdup("left");', "    s = NULL;", '    printf("%d\\n", depth(3));',
    "    free(list->next->next);", "    free(a);", "    free(a);", "    return s != 0;", "}", ""].join("\n") },
];

test("heap: after a run, every block with its line, what was given back and what twice; the crash does not lose the log", async () => {
  reset();
  const b = await eng.build(HEAP_PROJECT, undefined, true);
  assert.equal(b.ok, true, b.log);
  assert.match(b.log, / @\/tmp\/\.cc-wrap -lm\n/, "the tracker's linker options stay out of the way in the log");
  assert.equal(await eng.heap(), null, "nothing has run yet");
  await eng.start("run");
  const end = await next(["exited", "error"]);
  assert.equal(end.state, "error", `musl stops a double free: ${JSON.stringify(end)}`);
  const h = await eng.heap();
  const s = heapState(h.events);
  assert.deepEqual([h.events.length, s.now, s.peak, s.total, h.cut], [18, 37, 245, 261, false]);
  assert.deepEqual([...perLine(s.blocks).values()].map((r) => `${r.file}:${r.line} ${r.calls}x ${r.total} now ${r.now}`),
    ["list.c:5 3x 48 now 32", "main.c:17 1x 16 now 0", "main.c:18 1x 160 now 0", "main.c:19 1x 5 now 5", "main.c:7 4x 32 now 0"]);
  const big = s.blocks.find((x) => x.size === 160);
  assert.deepEqual([big.freed, big.twice], [{ file: "main.c", line: 23 }, { file: "main.c", line: 24 }]);
  assert.deepEqual(s.blocks.find((x) => x.size === 16 && x.file === "main.c").freed, { file: "main.c", line: 18 }, "realloc gave the first block back");
  assert.equal(h.rss, null, "a crash runs no destructor: no process peak");
});

test("heap: paused, the blocks no pointer reaches are found; locals of every frame up to main count", async () => {
  reset();
  assert.equal((await eng.build(HEAP_PROJECT, undefined, true)).ok, true);
  await eng.start("continue", [{ file: "main.c", line: 21 }, { file: "main.c", line: 9 }]);
  let s = await next(["paused", "error", "exited"]);
  assert.deepEqual([s.state, s.line], ["paused", 21]);
  let h = await eng.heap();
  const st = heapState(h.events);
  const left = st.blocks.find((x) => x.size === 5);
  assert.deepEqual(h.lost, [left.addr], "only the string: s = NULL dropped its pointer");
  assert.ok(h.stack > 0 && h.stack < 4096, `stack in use: ${h.stack}`);
  const stack0 = h.stack;
  await eng.resume("continue");
  s = await next(["paused"]);
  assert.deepEqual([s.line, s.fn], [9, "depth"]);       // the deepest call gives its block back first
  h = await eng.heap();
  assert.equal(heapState(h.events).live.size, 9, "3 nodes, the array, the string, 4 blocks of depth()");
  assert.equal(h.lost.length, 1, "p of every depth() frame up the stack keeps its block");
  assert.ok(h.stack > stack0, "four calls deeper, more stack");
  await eng.stop();
});

test("heap: a process peak after a normal end; a program without malloc has an empty log", async () => {
  reset();
  assert.equal((await eng.build([{ name: "main.c", text: "#include <stdio.h>\nint main(void)\n{\n    printf(\"hi\\n\");\n    return 0;\n}\n" }], undefined, true)).ok, true);
  await eng.start("run");
  assert.deepEqual(await next(["exited", "error"]), { state: "exited", code: 0 });
  const h = await eng.heap();
  assert.deepEqual(h.events, []);
  assert.ok(h.rss > 100, `peak in KB: ${h.rss}`);
});

// One program through the tracker: what it printed, how it ended, and its log
async function tracked(files, flags, input) {
  reset();
  const b = await eng.build(typeof files === "string" ? [{ name: "main.c", text: files }] : files, flags, true);
  assert.equal(b.ok, true, b.log);
  await eng.start("run");
  if (input) await eng.input(input);
  return { end: await next(["exited", "error"]), heap: await eng.heap() };
}

test("a Build without memory tracking adds nothing to the program, and has no log", async () => {
  reset();
  const b = await eng.build(HEAP_PROJECT);
  assert.equal(b.ok, true, b.log);
  assert.match(b.log, / main\.c \/tmp\/\.cc-stdout\.o -lm\n/);
  assert.equal((await vm.exec("sh", ["-c", "nm /tmp/prog | grep -c __wrap_"])).stdout.trim(), "0");
  await eng.start("run");
  await next(["exited", "error"]);
  assert.equal(await eng.heap(), null);
  await eng.start("continue", [{ file: "main.c", line: 21 }]);
  await next(["paused"]);
  assert.equal(await eng.heap(), null, "nothing is asked of gdb at a stop");
  await eng.stop();
});

test("heap: a program's own getline (K&R's) in another file gets its own arguments", async () => {
  const r = await tracked([
    { name: "main.c", text: '#include <stdio.h>\nint getline(char s[], int lim);\nint main(void)\n{\n    char line[100];\n    int n = getline(line, 100);\n    printf("%d [%s]\\n", n, line);\n    return 0;\n}\n' },
    { name: "gl.c", text: "#include <stdio.h>\nint getline(char s[], int lim)\n{\n    int c, i;\n    for (i = 0; i < lim - 1 && (c = getchar()) != EOF && c != '\\n'; ++i) s[i] = c;\n    s[i] = 0;\n    return i;\n}\n" },
  ], "-Wall -std=c99", "hello\n");
  assert.deepEqual(r.end, { state: "exited", code: 0 });
  assert.match(text(), /5 \[hello\]/);
});

test("heap: the C library's getline, a child process, and -no-pie", async () => {
  let r = await tracked("#include <stdio.h>\n#include <stdlib.h>\nint main(void)\n{\n    char *l = NULL;\n    size_t n = 0;\n    getline(&l, &n, stdin);\n    free(l);\n    return 0;\n}\n", undefined, "hello\n");
  assert.deepEqual(r.heap.events.map((e) => [e.op, e.line]), [[1, 7], [2, 8]]);
  r = await tracked("#include <stdlib.h>\n#include <unistd.h>\n#include <sys/wait.h>\nint main(void)\n{\n    int *a = malloc(40);\n    if (fork() == 0) {\n        free(a);\n        exit(0);\n    }\n    wait(NULL);\n    free(a);\n    return 0;\n}\n");
  assert.deepEqual(heapState(r.heap.events).blocks.map((b) => [b.freed.line, b.twice]), [[12, null]], "the child's free is not the program's second one");
  r = await tracked("#include <stdlib.h>\nint main(void)\n{\n    return malloc(40) == 0;\n}\n", "-no-pie");
  assert.deepEqual(r.heap.events.map((e) => [e.file, e.line]), [["main.c", 4]]);
});

// every stop of a program, with the page's own rule (two checks in a row): the lines that ever say "no pointer left"
async function everLost(src, at, mode, stops) {
  reset();
  assert.equal((await eng.build([{ name: "main.c", text: src }], undefined, true)).ok, true);
  await eng.start("continue", [{ file: "main.c", line: at }]);
  const said = [];
  let s = await next(["paused", "exited", "error"]), l = NO_LOST;
  for (let k = 0; k < stops && s.state === "paused"; k++) {
    const h = await eng.heap(), st = heapState(h.events);
    if (h.lost) l = checkLost(l, st, new Set(h.lost), s);
    for (const id of l.since.keys()) said.push(`${st.blocks[id].line} at ${s.line}`);
    eng.resume(mode);
    s = await next(["paused", "exited", "error"]);
  }
  await eng.stop();
  return said;
}

test("heap: a block waiting in an unfinished expression is not called unreachable; with several threads nothing is", async () => {
  const tree = "#include <stdio.h>\n#include <stdlib.h>\nstruct t { int v; struct t *l, *r; };\nstruct t *mk(int v, struct t *l, struct t *r)\n{\n    struct t *n = malloc(sizeof *n);\n    n->v = v;\n    n->l = l;\n    n->r = r;\n    return n;\n}\nint main(void)\n{\n    struct t *root = mk(1, mk(2, NULL, NULL), mk(3, mk(4, NULL, NULL), NULL));\n    printf(\"%d\\n\", root->v);\n    root = NULL;\n    printf(\"a\\n\");\n    printf(\"b\\n\");\n    return 0;\n}\n";
  const said = await everLost(tree, 14, "step", 40);
  assert.deepEqual([...new Set(said)], ["6 at 18", "6 at 19", "6 at 20"], "only after root = NULL, at the second check");
  assert.equal(said.length, 12, "and then all four nodes");
  assert.deepEqual(await everLost("#include <stdlib.h>\n#include <pthread.h>\nvoid *w(void *x)\n{\n    int a = 1;\n    a = 2;\n    a = 3;\n    a = 4;\n    return x;\n}\nint main(void)\n{\n    int *p = malloc(40);\n    pthread_t t;\n    pthread_create(&t, NULL, w, NULL);\n    pthread_join(t, NULL);\n    p[0] = 1;\n    return p[0];\n}\n", 5, "next", 4), []);
});

test("heap: a pointer into the middle of a block reaches it; paused in main, another thread's blocks are left alone", async () => {
  const lostAt = async (src, line) => {
    reset();
    assert.equal((await eng.build([{ name: "main.c", text: src }], undefined, true)).ok, true);
    await eng.start("continue", [{ file: "main.c", line }]);
    assert.equal((await next(["paused", "exited", "error"])).state, "paused");
    const h = await eng.heap();
    await eng.stop();
    return h.lost && h.lost.length;
  };
  assert.equal(await lostAt("#include <stdlib.h>\nint main(void)\n{\n    int *a = malloc(40), *b = malloc(8);\n    int *mid = a + 5;\n    a = NULL;\n    b = NULL;\n    return mid == 0;\n}\n", 8), 1, "only b");
  assert.equal(await lostAt("#include <stdlib.h>\n#include <unistd.h>\n#include <pthread.h>\nvolatile int ready, stop;\nvoid *w(void *x)\n{\n    int *q = malloc(8);\n    ready = 1;\n    while (!stop) usleep(1000);\n    free(q);\n    return x;\n}\nint main(void)\n{\n    pthread_t t;\n    pthread_create(&t, NULL, w, NULL);\n    while (!ready) usleep(1000);\n    stop = 1;\n    pthread_join(t, NULL);\n    return 0;\n}\n", 18), null);
});

test("heap: big memory stays out of the way of stepping", async () => {
  // what one check costs with 2,000 blocks, with a global of 4 MB, and that above the limit there is none
  const list = (n) => `#include <stdlib.h>\nint grid[1000][1000];\nstruct node { int v; struct node *next; };\nint main(void)\n{\n    struct node *h = NULL;\n    for (int i = 0; i < 1000000; i++) grid[i / 1000][i % 1000] = i;\n    for (int i = 0; i < ${n}; i++) { struct node *k = malloc(sizeof *k); k->v = i; k->next = h; h = k; }\n    h = h->next;\n    return h->v;\n}\n`;
  for (const [n, want] of [[1500, 0], [2500, null]]) {
    reset();
    assert.equal((await eng.build([{ name: "main.c", text: list(n) }], undefined, true)).ok, true);
    await eng.start("continue", [{ file: "main.c", line: 9 }]);
    await next(["paused"]);
    await eng.heap();                      // the first one reads the whole log
    const t = performance.now(), h = await eng.heap(), ms = performance.now() - t;
    assert.equal(h.lost && h.lost.length, want);
    assert.ok(ms < 400, `${n} blocks and 4 MB of globals: ${Math.round(ms)} ms a stop`);
    await eng.stop();
  }
});

// every kind of thing a pointer can point to, in one program, two files and three functions
const KINDS = [{ name: "main.c", text: `#include <stdio.h>
#include <stdlib.h>
#include "tree.h"

int count = 3;
static int *gp = &count;

int add(int a, int b)
{
    return a + b;
}

int *dangling(void)
{
    int gone = 7;
    int *volatile keep = &gone;
    return keep;
}

void look(struct node *root, int *arr)
{
    char buf[16] = "hello";
    char *inbuf = buf + 2;
    const char *lit = "literal";
    int *none = NULL;
    int (*fn)(int, int) = add;
    int *end = arr + 4;
    struct node **pp = &root;
    void *raw = arr;
    int *wild = (int *)8;
    struct pair { int x; int *y; } s = { 1, arr + 1 };
    char *names[3] = { buf, "x", NULL };
    printf("%d", *arr);
    int *late = arr + 2;
    printf("%d %s %s %p %d %p %p %p %p %d %s %p", *late, inbuf, lit, (void *)none, fn(1, 2), (void *)end, (void *)pp, raw, (void *)wild, *s.y, names[0], (void *)gp);
}

int main(void)
{
    int arr[4] = { 1, 2, 3, 4 };
    struct node *root = make(1);
    root->left = make(2);
    root->right = make(3);
    int *nums = malloc(3 * sizeof *nums);
    nums[0] = 5; nums[1] = 6; nums[2] = 7;
    int *mid = &nums[1];
    char *old = malloc(8);
    free(old);
    int *dang = dangling();
    look(root, arr);
    free(nums);
    return *mid + (dang != 0);
}
` }, { name: "tree.c", text: `#include <stdlib.h>
#include "tree.h"
struct node *make(int v)
{
    struct node *n = malloc(sizeof *n);
    n->value = v;
    n->left = n->right = NULL;
    return n;
}
` }, { name: "tree.h", text: "struct node { int value; struct node *left, *right; };\nstruct node *make(int v);\n" }];

test("pointers: every kind of target is named, as gdb itself says", async () => {
  reset();
  const b = await eng.build(KINDS, undefined, true);
  assert.equal(b.ok, true, b.log);
  await eng.start("continue", [{ file: "main.c", line: 33 }]);
  assert.equal((await next(["paused"])).line, 33);
  const hp = await eng.heap(), snap = await eng.look();
  const st = heapState(hp.events), all = pointers(snap, st, KINDS), by = (n, fn) => all.find((p) => p.name === n && (!fn || p.fn === fn));
  const says = (n, fn) => { const t = by(n, fn).target; return `${t.kind}: ${t.label}` + (t.file ? ` @${t.file}:${t.line}` : ""); };
  assert.equal(says("root", "look"), "block: 24 B block 1 of line 5 @tree.c:5");
  assert.equal(says("arr", "look"), "var: arr[0] @main.c:40");
  assert.equal(says("inbuf"), "var: buf[2] @main.c:22");
  assert.equal(says("lit"), 'text: "literal"');
  assert.equal(says("none"), "null: NULL");
  assert.equal(says("fn"), "fn: add() @main.c:8");
  assert.equal(says("end"), "end: just past the end of arr @main.c:40");
  assert.equal(says("pp"), "var: root @main.c:20");
  assert.equal(says("raw"), "var: arr @main.c:40");
  assert.equal(says("wild"), "bad: nothing (no memory there)");
  assert.equal(says("s.y"), "var: arr[1] @main.c:40");
  assert.equal(says("names[0]"), "var: buf[0] @main.c:22");
  assert.equal(says("names[1]"), 'text: "x"');
  assert.equal(says("names[2]"), "null: NULL");
  assert.equal(says("gp"), "var: count @main.c:5");
  assert.equal(says("root", "main"), "block: 24 B block 1 of line 5 @tree.c:5");
  assert.equal(says("nums"), "block: 12 B block @main.c:44");
  assert.equal(says("mid"), "block: 12 B block, 4 bytes in @main.c:44");
  assert.equal(says("old"), "freed: memory freed on line 48 @main.c:48");
  assert.match(says("dang"), /^(dead: a function that has returned|stack: )/);
  assert.equal(by("late").target.kind, "unset", "its line has not run");
  assert.deepEqual([by("root", "look").line, by("root", "main").line], [20, 41]);
  // gdb's own word on the addresses
  const ev = async (e) => parseInt((await eng.mi.send(`-data-evaluate-expression ${JSON.stringify("(long)(" + e + ")")}`)).value, 10);
  for (const n of ["root", "arr", "inbuf", "lit", "end", "raw", "s.y", "names[0]"]) assert.equal(by(n, "look").to, await ev(n), n);
  assert.equal(by("pp").to, await ev("&root"));
  // the pointers inside the blocks, and the picture's rows
  const inBlocks = all.filter((p) => p.frame === -2).map((p) => `${p.name} -> ${p.target.label}`).sort();
  assert.deepEqual(inBlocks, ["left -> 24 B block 2 of line 5", "left -> NULL", "left -> NULL", "right -> 24 B block 3 of line 5", "right -> NULL", "right -> NULL"]);
  assert.equal(snap.objs.length, 4);
  assert.deepEqual(snap.objs.find((o) => o.s === 12).rows, [{ n: "", v: "{5, 6, 7}", to: null }]);
  const main = snap.frames.find((f) => f.fn === "main");
  assert.deepEqual(main.vars.find((v) => v.n === "arr").rows, [{ n: "", v: "{1, 2, 3, 4}", to: null }]);
  // and it has not moved the program or the frame the page looks at
  assert.equal((await eng.stack())[0].line, 33);
  assert.match((await eng.watch("buf", 0)).value, /^"hello/);
  await eng.stop();
});

test("pointers: the line under way, a for loop, recursion, big arrays, no tracking", async () => {
  reset();
  const code = `#include <stdio.h>
struct n { struct n *next; int v; };
int depth(struct n *p)
{
    return p ? 1 + depth(p->next) : 0;
}
int main(void)
{
    static int big[300000];
    int huge[200000];
    struct n b = { NULL, 2 }, a = { &b, 1 };
    int *q = &a.v;
    for (struct n *p = &a; p; p = p->next)
        *q += p->v;
    huge[0] = big[0] = depth(&a);
    return huge[0] + *q;
}
`;
  const files = [{ name: "main.c", text: code }];
  await eng.build(files);
  await eng.start("continue", [{ file: "main.c", line: 12 }, { file: "main.c", line: 13 }, { file: "main.c", line: 5 }]);
  await next(["paused"]);
  const at = async () => pointers(await eng.look(), null, files);
  assert.equal((await at()).find((p) => p.name === "q").target.kind, "unset", "line 12 is about to run");
  await eng.resume("continue"); await next(["paused"]);
  let l = await at();
  assert.equal(l.find((p) => p.name === "q").target.label, "a.v");
  assert.equal(l.find((p) => p.name === "p")?.target.kind ?? "unset", "unset", "the for has not begun");
  await eng.resume("next"); await next(["paused"]);
  assert.equal((await at()).find((p) => p.name === "p").target.label, "a");
  await eng.resume("next"); await next(["paused"]);
  l = await at();
  assert.equal(l.find((p) => p.name === "p").target.label, "a", "the for again, before p = p->next");
  await eng.setBreakpoints([{ file: "main.c", line: 5 }]);
  for (let i = 0; i < 3; i++) { await eng.resume("continue"); await next(["paused"]); }
  const t = Date.now();
  l = await at();
  assert.ok(Date.now() - t < 400, `${Date.now() - t} ms`);
  assert.deepEqual(l.filter((p) => p.name === "p").map((p) => [p.frame, p.target.label]), [[0, "NULL"], [1, "b"], [2, "a"]]);
  await eng.stop();
  assert.equal(await eng.look(), null, "nothing to look at");
});

test("pointers: more than 64 calls deep, a pointer to a call that is not shown says so; where the stack ends is never guessed", async () => {
  reset();
  const files = [{ name: "main.c", text: "#include <stdio.h>\nint depth(int n, int *p)\n{\n    if (n == 0) {\n        return *p;\n    }\n    return depth(n - 1, p) + 1;\n}\nint main(void)\n{\n    int x = 5;\n    int *q = &x;\n    int r = depth(70, q);\n    printf(\"%d\\n\", r);\n    return 0;\n}\n" }];
  assert.equal((await eng.build(files, undefined, true)).ok, true);
  await eng.start("continue", [{ file: "main.c", line: 5 }, { file: "main.c", line: 14 }]);
  assert.equal((await next(["paused"])).line, 5);
  let snap = await eng.look();
  const p = pointers(snap, heapState((await eng.heap()).events), files).find((x) => x.name === "p" && x.frame === 0);
  assert.equal(snap.frames.length, 64);
  assert.deepEqual([p.target.kind, p.target.label], ["far", "the stack of an earlier call, not shown"]);
  assert.equal(snap.top, 0, "main's frame is out of reach: where the stack ends is not known");
  await eng.resume("continue");
  assert.equal((await next(["paused"])).line, 14);
  snap = await eng.look();
  assert.ok(snap.top > snap.low, `top - low = ${snap.top - snap.low}`);
  assert.equal(pointers(snap, null, files).find((x) => x.name === "q").target.label, "x");
  await eng.stop();
});

test("memory: bytes, places by name, changing them, what is mapped where", async () => {
  reset();
  await eng.build([{ name: "main.c", text: `#include <stdlib.h>
#include <string.h>
int global = 0x55667788;
int main(void)
{
    int x = 0x11223344, small = 5;
    int *p = malloc(16);
    char s[8] = "abc";
    memset(p, 0xAA, 16);
    x++;
    return x == 9 ? 7 : small;
}
` }]);
  await eng.start("continue", [{ file: "main.c", line: 10 }]);
  await next(["paused"]);
  const at = (t) => eng.place(t, 0);
  const bytes = async (t, n) => [...(await eng.memory(await at(t), n))].map((b) => (b == null ? "--" : b.toString(16).padStart(2, "0"))).join(" ");
  assert.equal(await bytes("x", 4), "44 33 22 11");
  assert.equal(await bytes("&x", 4), "44 33 22 11");
  assert.equal(await bytes("p", 4), "aa aa aa aa", "a pointer: what it points to");
  assert.equal(await bytes("p + 3", 4), "aa aa aa aa");
  assert.equal(await bytes("s", 4), "61 62 63 00");
  assert.equal(await bytes("global", 4), "88 77 66 55");
  const a = await at("x");
  assert.equal(await at("0x" + a.toString(16)), a);
  assert.equal(await at(String(a)), a);
  assert.equal(await at("small"), await at("&small"), "a number in a variable is not an address");
  await assert.rejects(at("nosuch"), /No symbol "nosuch"/);
  await assert.rejects(at("x +"), /./);
  assert.deepEqual([...(await eng.memory(8, 4))], [null, null, null, null], "nothing there");
  const maps = await eng.maps();
  const inside = (v) => maps.find((m) => v >= m.from && v < m.to);
  assert.equal(inside(a).name, "[stack]");
  assert.match(inside(await at("global")).name, /\/prog$/);
  assert.match(inside(await at("main")).perm, /x/);
  // the end of a mapping: what is there, and dashes for what is not
  const end = inside(a).to, edge = await eng.memory(end - 4, 8);
  assert.deepEqual([...edge].map((b) => b == null), [false, false, false, false, true, true, true, true]);
  // changed by hand: the program sees it
  await eng.poke(a, [8, 0, 0, 0]);
  assert.equal((await eng.watch("x", 0)).value, "8");
  await assert.rejects(eng.poke(8, [1]), /./);
  await eng.resume("continue");
  assert.equal((await next(["exited"])).code, 7);
  assert.equal(await eng.memory(a, 4), null);
  assert.equal(await eng.maps(), null);
});

test("unset: gcc's guesses about values used before they are set, with their lines", async () => {
  const src = "#include <stdio.h>\nint main(void)\n{\n    int sum;\n    for (int i = 0; i < 3; i++)\n        sum += i;\n    int x;\n    printf(\"%d %d\\n\", sum, x);\n    return 0;\n}\n";
  const d = await eng.unset([{ name: "main.c", text: src }]);
  assert.deepEqual(d.map((x) => [x.file, x.line]), [["main.c", 6], ["main.c", 8]], JSON.stringify(d));
  assert.match(d[1].msg, /'x' is used uninitialized/);
});

// the processes of these names (there is no pgrep in the image)
const running = async (...names) => (await vm.exec("sh", ["-c", "cat /proc/[0-9]*/comm 2>/dev/null"])).stdout.split("\n").filter((n) => names.includes(n));

test("one gdb serves every session: the second start is quick, and knows the new program and only the new breakpoints", async () => {
  const prog = (k) => [{ name: "main.c", text: `#include <stdio.h>\nint f(int a)\n{\n    return a + ${k};\n}\nint main(void)\n{\n    int x = f(${k});\n    printf("%d\\n", x);\n    return 0;\n}\n` }];
  const pid = async () => (await vm.exec("sh", ["-c", "pidof gdb"])).stdout.trim();
  // ended by itself, stopped while paused, stopped while it runs, crashed: each leaves a gdb the next session can use
  const ends = [
    async () => { await eng.resume("continue"); await next(["exited"]); },
    async () => { await eng.stop(); },
    async () => { await eng.resume("continue"); await next(["exited"]); },
  ];
  let first = "";
  for (let k = 1; k <= 3; k++) {
    reset();
    await eng.build(prog(k));
    const t = Date.now();
    await eng.start("continue", [{ file: "main.c", line: 4 }]);
    const at = await next(["paused", "error", "exited"]);
    assert.deepEqual([at.state, at.line], ["paused", 4]);
    if (k === 1) first = await pid(); else assert.equal(await pid(), first, `session ${k} has a gdb of its own`);
    assert.equal((await eng.vars(0)).args[0].value, String(k));
    reset();
    await eng.start("continue", [{ file: "main.c", line: 9 }]);      // the breakpoint of line 4 is gone
    const two = await next(["paused", "error", "exited"]);
    assert.deepEqual([two.state, two.line], ["paused", 9]);
    assert.equal((await eng.vars(0)).locals[0].value, String(2 * k));
    await ends[k - 1]();
    if (k === 2) continue;
    assert.equal(text(), `${2 * k}\n`);
  }
  // Stop while the program waits for input, then Stop while gdb itself is only just starting
  reset();
  await eng.build([{ name: "main.c", text: '#include <stdio.h>\nint main(void)\n{\n    int n;\n    scanf("%d", &n);\n    return n;\n}\n' }]);
  await eng.start("continue", []);
  await new Promise((r) => setTimeout(r, 300));
  await eng.stop();
  reset();
  await eng.start("step", []);
  assert.equal((await next(["paused"])).line, 3);
  assert.equal(await pid(), first, "Stop while running costs the gdb");
  const starting = eng.start("step", []);
  await eng.stop();
  await starting.catch(() => {});
  reset();
  await eng.start("step", []);
  assert.equal((await next(["paused"])).line, 3);
  await eng.stop();
  for (let i = 0; i < 40 && (await running("prog")).length; i++) await new Promise((r) => setTimeout(r, 50));
  assert.deepEqual(await running("prog"), [], "a program is left running");
});

test("a gdb that dies between two sessions is replaced", async () => {
  reset();
  await eng.build(week);
  await eng.start("step", []);
  await next(["paused"]);
  await eng.stop();
  await new Promise((r) => setTimeout(r, 300));
  await vm.exec("sh", ["-c", "kill -9 $(pidof gdb)"]);
  await new Promise((r) => setTimeout(r, 300));
  reset();
  await eng.start("step", []);
  assert.equal((await next(["paused", "error"])).state, "paused");
  // and one that dies during a session ends that session
  reset();
  await vm.exec("sh", ["-c", "kill -9 $(pidof gdb)"]);
  assert.match((await next(["error"])).msg, /debugger/);
});

test("a Build can be cancelled: gcc is gone, nothing is reported, the next Build works", async () => {
  const slow = [{ name: "main.c", text: "#define A(x) x+x+x+x+x+x+x+x\n#define B(x) A(A(x))\n#define C(x) B(B(x))\nint main(void)\n{\n    volatile int v = 1;\n    return C(C(v));\n}\n" }];
  const t = Date.now(), b = eng.build(slow);
  setTimeout(() => eng.cancel(), 900);
  const r = await b;
  assert.equal(r.cancelled, true, r.log.slice(0, 300));
  assert.deepEqual([r.ok, r.diags], [false, []]);
  assert.ok(Date.now() - t < 4000, `${Date.now() - t} ms`);
  await new Promise((ok) => setTimeout(ok, 300));
  assert.deepEqual(await running("cc1", "gcc", "as", "ld"), [], "a compiler is left running");
  // pressed again at once: the next Build is not the one that is ended
  const again = eng.build(slow);
  setTimeout(() => eng.cancel(), 700);
  assert.equal((await again).cancelled, true);
  assert.equal((await eng.build(week)).ok, true);
  eng.cancel();      // nothing to cancel: nothing happens
  assert.equal((await eng.build(week)).ok, true);
});

test("with several CPU cores the files are compiled side by side: same messages, same program", async () => {
  const bad = [{ name: "a.c", text: "int a(void)\n{\n    int unused;\n    return nope;\n}\n" }, { name: "b.c", text: "int a(void);\nint main(void)\n{\n    int u2;\n    return a() + c();\n}\n" }];
  const link = [{ name: "a.c", text: "int gone(void);\nint a(void)\n{\n    return gone();\n}\n" }, { name: "b.c", text: "int a(void);\nint main(void)\n{\n    return a();\n}\n" }];
  const one = [await eng.build(bad), await eng.build(link)];
  eng.cpus = 2;
  try {
    const two = [await eng.build(bad), await eng.build(link)];
    for (const i of [0, 1]) assert.deepEqual([two[i].ok, two[i].diags], [one[i].ok, one[i].diags]);
    assert.match(two[0].log, /^\$ gcc .* -c .*a\.c\n/);
    reset();
    assert.equal((await eng.build(week, undefined, true)).ok, true);
    await eng.start("run");
    assert.equal((await next(["exited", "error"])).code, +read("proj/bug.code"));
    assert.equal(text(), read("proj/bug.out"));
    const slow = [...week, { name: "slow.c", text: "#define A(x) x+x+x+x+x+x+x+x\n#define B(x) A(A(x))\n#define C(x) B(B(x))\nint slow(void)\n{\n    volatile int v = 1;\n    return C(C(v));\n}\n" }], b = eng.build(slow);
    setTimeout(() => eng.cancel(), 900);
    assert.equal((await b).cancelled, true);
  } finally { eng.cpus = 1; }
});

test("the user's gcc options are used, and the defaults accept pre-C99 habits as gcc 13 does", async () => {
  const old = [{ name: "main.c", text: "#include <stdio.h>\nvoid show();\nmain()\n{\n    show(5);\n    return 0;\n}\nvoid show(int n) { printf(\"%d\\n\", n); }\n" }];
  let b = await eng.build(old);
  assert.equal(b.ok, true, b.log);
  assert.ok(b.diags.some((d) => d.sev === "warning" && /return type defaults to 'int'/.test(d.msg)), b.log);
  b = await eng.build(old, "-std=c23");
  assert.equal(b.ok, false, "C23 refuses the same file");
  b = await eng.build([{ name: "main.c", text: "int main(void) { int unused; return 0; }\n" }], "-Wall -Werror");
  assert.equal(b.ok, false);
  assert.match(b.diags[0].msg, /unused variable.*-Werror/);
});

test("reference: every program in tests/ref prints what real GCC's build prints", async (t) => {
  const names = readdirSync(here + "ref").filter((f) => f.endsWith(".c")).map((f) => f.slice(0, -2)).sort();
  assert.ok(names.length >= 20);
  for (const name of names) {
    await t.test(name, async () => {
      reset();
      const b = await eng.build([{ name: "main.c", text: read(`ref/${name}.c`) }]);
      assert.equal(b.ok, true, b.log);
      await eng.start("run");
      await next(["running"]);
      if (existsSync(`${here}ref/${name}.in`)) eng.input(read(`ref/${name}.in`));
      eng.eof();
      const end = await next(["exited", "error"]);
      assert.deepEqual(end, { state: "exited", code: +read(`ref/${name}.code`) });
      // a terminal echoes the typed input and ^D; the reference was made with a file as input
      const typed = existsSync(`${here}ref/${name}.in`) ? read(`ref/${name}.in`) : "";
      let want = read(`ref/${name}.out`);
      for (const [windows, linux] of PLATFORM[name] || []) {
        assert.ok(want.includes(windows + "\n"), `the reference of ${name} no longer has the line "${windows}"`);
        want = want.replace(windows + "\n", linux + "\n");
      }
      assert.equal(stripEcho(text(), typed), want);
    });
  }
});

// removes the terminal's echo of the typed lines (each appears once, at the start of a line or after a prompt)
function stripEcho(shown, typed) {
  let s = shown;
  for (const line of typed.split("\n").filter(Boolean)) { const at = s.indexOf(line + "\n"); if (at >= 0) s = s.slice(0, at) + s.slice(at + line.length + 1); }
  return s.replace(/\^D\x08\x08/g, "");
}
