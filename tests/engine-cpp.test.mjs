// C++ on the real image and its extra disk (out/cpp.erofs), in Node. `npm run get-image` fetches both.
import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { createKernel } from "unkernel";
import { GccEngine, DEFAULT_CPP_FLAGS, parseDiagnostics, leadingIncludes } from "../src/engine-gcc.js";
import { CPP_EXAMPLES } from "../src/examples.js";
import { heapState, perLine } from "../src/heap.js";
import { CPP_HEADERS } from "../src/complete.js";
import { pointers } from "../src/pointers.js";

const out = fileURLToPath(new URL("../out/", import.meta.url));
let vm, eng, said, states, waiters;
const next = (want, ms = 30000) => {
  const hit = states.find((s) => want.includes(s.state));
  if (hit) { states = states.slice(states.indexOf(hit) + 1); return Promise.resolve(hit); }
  return new Promise((ok, bad) => {
    const timer = setTimeout(() => bad(new Error(`no ${want} state within ${ms} ms; console so far: ${JSON.stringify(said.slice(-300))}`)), ms);
    waiters.push((s) => { if (!want.includes(s.state)) return false; clearTimeout(timer); states = []; ok(s); return true; });
  });
};
const reset = () => { said = ""; states = []; waiters = []; };
const text = () => said.replace(/\r\n/g, "\n");
const example = (id) => CPP_EXAMPLES.find((x) => x.id === id).files;
const main = (code) => [{ name: "main.cpp", text: code }];
const build = async (files, track) => { const t = Date.now(), b = await eng.build(files, DEFAULT_CPP_FLAGS, track); return { ...b, ms: Date.now() - t }; };
const run = async (files, type) => { reset(); const b = await build(files); assert.equal(b.ok, true, b.log); await eng.start("run"); if (type) eng.input(type); const s = await next(["exited", "error"]); return [s.code ?? s.signal, text()]; };

before(async () => {
  for (const f of ["cc.erofs", "cpp.erofs"]) if (!existsSync(out + f)) throw new Error(`out/${f} is missing: run \`npm run get-image\``);
  vm = await createKernel({ distro: out + "cc.erofs", disks: [{ kind: "file", path: out + "cpp.erofs", readOnly: true }], memoryMiB: 768 });
  reset();
  eng = new GccEngine(vm, { output: (t) => { said += t; }, state: (s) => { const w = waiters.findIndex((f) => f(s)); if (w >= 0) waiters.splice(w, 1); else states.push(s); } }, { cpp: true });
});
after(async () => {
  await eng?.stop();
  vm?.write("poweroff\n");
  await Promise.race([vm?.exited, new Promise((r) => setTimeout(r, 5000))]);
  setTimeout(() => process.exit(process.exitCode || 0), 200).unref();
});

test("every C++ header that the list of suggestions offers exists", async () => {
  const b = await build(main(CPP_HEADERS.map((h) => `#if !__has_include(<${h}>)\n#error missing ${h}\n#endif\n`).join("") + "int main() {}\n"));
  assert.equal(b.ok, true, b.log);
});

test("the includes a file begins with", () => {
  assert.deepEqual(leadingIncludes("// a\n/* b\n c */\n#include <iostream>\n  #  include   <vector> // v\n\n#include <map>\nint x;\n#include <set>\n"), ["#include <iostream>", "#include <vector>", "#include <map>"]);
  assert.deepEqual(leadingIncludes("#define X\n#include <iostream>\n"), []);
  assert.deepEqual(leadingIncludes("#include <iostream>"), ["#include <iostream>"]);
  assert.deepEqual(leadingIncludes("int main() {}\n"), []);
  assert.deepEqual(leadingIncludes("#include <iostream> int x;\n"), []);
  assert.deepEqual(leadingIncludes(""), []);
  // through the project's own headers, as far as they begin with includes too; what comes after such a header stays out
  const files = [{ name: "a.h", text: "#ifndef A_H\n#define A_H\n#include <string>\n#include <vector>\nclass A;\n#include <map>\n#endif\n" }, { name: "once.h", text: "#pragma once\n#include <set>\n" }, { name: "odd.h", text: "#define BIG 1\n#include <list>\n" }, { name: "loop.h", text: '#include "loop.h"\n#include <list>\n' }];
  assert.deepEqual(leadingIncludes('#include <iostream>\n#include "a.h"\n#include <deque>\n', files), ["#include <iostream>", "#include <string>", "#include <vector>"]);
  assert.deepEqual(leadingIncludes('#include "once.h"\nint x;\n', files), ["#include <set>"]);
  assert.deepEqual(leadingIncludes('#include "odd.h"\n', files), []);
  assert.deepEqual(leadingIncludes('#include "gone.h"\n#include <set>\n', files), []);
  assert.deepEqual(leadingIncludes('#include "loop.h"\n', files), []);
  // a long head of comments, with and without an include after it, takes no time
  const head = "/* a line ** of a head */\n".repeat(300), t = Date.now();
  assert.deepEqual(leadingIncludes(head + "int x;\n"), []);
  assert.deepEqual(leadingIncludes(head + "/* not closed"), []);
  assert.deepEqual(leadingIncludes(head + "#include <map>\n"), ["#include <map>"]);
  assert.ok(Date.now() - t < 200, `${Date.now() - t} ms`);
});

test("a C++ error inside a library header points to the line of the program that caused it", () => {
  const d = parseDiagnostics(`In file included from /usr/include/c++/15.2.0/algorithm:61,
                 from main.cpp:1:
/usr/include/c++/15.2.0/bits/stl_algo.h: In instantiation of 'void std::__sort(...)':
/usr/include/c++/15.2.0/bits/stl_algo.h:1234:18:   required from 'void std::sort(...)'
main.cpp:9:14:   required from here
    9 |     std::sort(v.begin(), v.end());
/usr/include/c++/15.2.0/bits/predefined_ops.h:45:23: error: no match for 'operator<'
main.cpp: In function 'int main()':
main.cpp:12:5: error: 'x' was not declared in this scope
`, true);
  assert.deepEqual(d.map((e) => [e.file, e.line, e.sev]), [["main.cpp", 9, "error"], ["main.cpp", 12, "error"]]);
});

test("every example builds without a word, and runs", async () => {
  assert.deepEqual(await run(example("hello")), [0, "Hello, world!\n1 squared is 1\n2 squared is 4\n3 squared is 9\n4 squared is 16\n5 squared is 25\n"]);
  assert.match((await run(example("input"), "Ann\n2\n1.5\n2.5\n"))[1], /Average: 2\n$/);
  assert.deepEqual(await run(example("words")), [0, "the: 3\nand: 2\nbird: 1\ncat: 1\ndog: 1\n"]);
  assert.deepEqual(await run(example("shapes")), [0, "Circle: 3.14159\nRectangle: 7\nTogether: 10.1416\n"]);
  assert.deepEqual(await run(example("refs")), [0, "inside swapCopies: a = 2, b = 1\nafter swapCopies:  x = 1, y = 2\nafter swapRefs:    x = 2, y = 1\n2 spaces\n"]);
  assert.deepEqual(await run(example("fraction")), [0, "1/2 + 1/3 = 5/6\n1/2 * 1/3 = 1/6\n1/2 + 1 = 3/2\n2/4 is the same as 1/2\n"]);
  assert.deepEqual(await run(example("stack")), [0, "25 16 9 4 1 \nhello world\n"]);
  assert.deepEqual(await run(example("unique")), [0, "first box is made\nsecond box is made\nthe block ends\nfirst box is gone\nstill here: second box\nsecond box is gone\n"]);
  assert.deepEqual(await run(example("errors")), [0, "7 / 2 = 3.5\n7 / 0 = error: division by zero\n7 / two = error: stod\n"]);
  assert.deepEqual(await run(example("file")), [0, "read back: line 1\nread back: line 2\nread back: line 3\n3 lines\n"]);
  for (const x of CPP_EXAMPLES) { const b = await build(x.files); assert.deepEqual([b.ok, b.diags], [true, []], x.id); }
});

test("the second Build is quick: headers are read once, and an unchanged file is not compiled again", async () => {
  // iostream comes ready-made, also the first time and as a part of more
  const hello = example("hello")[0].text, ready = await build(main(hello.replace("Hello", "Bye")));
  assert.ok(ready.ok && ready.ms < 3500, `${ready.ms} ms`);
  assert.match(ready.log, /^\$ g\+\+ .* -include \/opt\/cpp\/usr\/share\/cc-pch\/iostream\.h -c -o \S+ main\.cpp\n/);
  await eng.idle;
  // others are made in the background after the first Build, whatever order they stand in
  const mine = (a, n) => main(`${a.map((h) => `#include <${h}>\n`).join("")}int main() { return ${n}; }\n`);
  const first = await build(mine(["iostream", "random", "set"], 0));
  assert.match(first.log, /cc-pch\/iostream\.h/);
  await eng.idle;
  const second = await build(mine(["set", "iostream", "random"], 1));
  assert.match(second.log, /-include \/tmp\/\.cc-pch\//);
  assert.ok(first.ok && second.ok && second.ms < 3000 && second.ms < first.ms / 1.5, `${first.ms} ms, then ${second.ms} ms`);
  const part = await build(mine(["random", "iostream", "set", "map"], 2));
  assert.match(part.log, /-include \/tmp\/\.cc-pch\//, "as a part of more, too");
  await eng.idle;
  const s = example("shapes").map((f) => ({ ...f, text: f.text + "// once more\n" })), all = await build(s);
  assert.equal((all.log.match(/^\$ g\+\+ /gm) || []).length, 3);
  assert.equal((all.log.match(/ -include /g) || []).length, 2, "shape.cpp too: it begins with its own header, which begins with <string>");
  const edited = s.map((f) => (f.name === "main.cpp" ? { ...f, text: f.text.replace("Together", "Sum") } : f));
  const two = await build(edited);
  assert.ok(two.ok && two.ms < 4500, `${two.ms} ms`);
  assert.match(two.log, /shape\.cpp \(as before\)/);
  assert.match((await run(edited))[1], /Sum: 10\.1416\n$/);
  // a changed header makes everything that could use it new; so does another option; a warning is said again
  const header = edited.map((f) => (f.name === "shape.h" ? { ...f, text: f.text.replace("#include <string>", "#include <string>\n#define EXTRA 1") } : f));
  assert.doesNotMatch((await build(header)).log, /as before/);
  const other = await eng.build(header, "-Wall -std=gnu++20");
  assert.doesNotMatch(other.log, /as before|-include/, "what is ready-made is for the default options");
  const warn = [{ name: "main.cpp", text: "int f();\nint main() { int unused; return f(); }\n" }, { name: "f.cpp", text: "int f() { int u2; return 0; }\n" }];
  const w1 = await build(warn), w2 = await build(warn);
  assert.equal(w1.diags.length, 2);
  assert.deepEqual(w2.diags, w1.diags);
  // never kept: what another file or the clock could change
  const date = main('#include <iostream>\nint main() { std::cout << __TIME__; }\n');
  await build(date);
  assert.doesNotMatch((await build(date)).log, /as before/);
});

test("names without their include stay errors, other files' headers do not leak, C and C++ mix", async () => {
  await build(main("#include <iostream>\n#include <vector>\nint main() { std::vector<int> v; std::cout << v.size(); }\n"));
  const b = await build(main("#include <iostream>\nint main() { std::vector<int> v; std::cout << v.size(); }\n"));
  assert.equal(b.ok, false);
  assert.ok(b.diags.some((d) => d.sev === "error" && d.line === 2 && /vector/.test(d.msg)), b.log);
  const t = await build(main("#include <algorithm>\n#include <list>\nint main()\n{\n    std::list<int> l;\n    std::sort(l.begin(), l.end());\n}\n"));
  const e = t.diags.find((d) => d.sev === "error");
  assert.deepEqual([e.file, e.line], ["main.cpp", 6], JSON.stringify(t.diags.slice(0, 3)));
  assert.deepEqual(await run([{ name: "main.cpp", text: '#include <cstdio>\nextern "C" int twice(int);\nint main() { std::printf("%d\\n", twice(4)); }\n' }, { name: "t.c", text: "int twice(int x) { int class = x; return 2 * class; }\n" }]), [0, "8\n"]);
  assert.deepEqual(await run([{ name: "main.c", text: '#include <stdio.h>\nint main(void) { printf("C\\n"); return 3; }\n' }]), [3, "C\n"]);
  const miss = await build(main("#include <nosuch>\nint main() {}\n"));
  assert.deepEqual([miss.ok, miss.diags[0].line], [false, 1]);
});

test("a C++ Build can be cancelled while it reads the headers", async () => {
  const b = eng.build(main("#include <iostream>\n#include <regex>\n#include <random>\nint main() { }\n"), DEFAULT_CPP_FLAGS), t = Date.now();
  setTimeout(() => eng.cancel(), 1500);
  assert.equal((await b).cancelled, true);
  assert.ok(Date.now() - t < 3500);
  await new Promise((r) => setTimeout(r, 400));
  const left = (await vm.exec("sh", ["-c", 'for d in /proc/[0-9]*; do [ "$(readlink $d/cwd)" = /home/user/project ] && cat $d/comm; done 2>/dev/null'])).stdout;
  assert.doesNotMatch(left, /cc1plus|g\+\+/, "a compiler is left running");
  await eng.idle;
  assert.equal((await build(example("hello"))).ok, true);
});

test("debug: the library's values read well, Step into stays in the program, exceptions, overloads", async () => {
  reset();
  const code = `#include <iostream>
#include <map>
#include <memory>
#include <string>
#include <vector>
struct P { int x; std::string name; };
int add(int a, int b) { return a + b; }
double add(double a, double b) { return a + b; }
int main()
{
    std::vector<int> v = {3, 1, 2};
    std::string s = "hello";
    std::map<std::string, int> m = {{"one", 1}, {"two", 2}};
    P p = {7, "seven"};
    std::vector<P> ps = {p};
    std::unique_ptr<int> u = std::make_unique<int>(5);
    int &r = v[1];
    v.push_back(add(r, 4));
    std::cout << s << add(1.5, 2.0) << v.size() << m.size() << *u << ps.size() << std::endl;
    throw 42;
}
`;
  const b = await build(main(code));
  assert.equal(b.ok, true, b.log);
  await eng.start("continue", [{ file: "main.cpp", line: 18 }]);
  assert.equal((await next(["paused"])).line, 18);
  const L = Object.fromEntries((await eng.vars(0)).locals.map((n) => [n.name, n])), kids = (n) => (n.kids || []).map((k) => `${k.name}=${k.value}`);
  assert.deepEqual(kids(L.v), ["[0]=3", "[1]=1", "[2]=2"]);
  assert.equal(L.s.value, '"hello"');
  assert.deepEqual(kids(L.m), ['["one"]=1', '["two"]=2']);
  assert.deepEqual(kids(L.p), ["x=7", 'name="seven"']);
  assert.deepEqual(kids(L.ps.kids[0]), ["x=7", 'name="seven"']);
  assert.equal((await eng.watch("v.size()", 0)).value, "3");
  assert.equal((await eng.watch("s", 0)).value, '"hello"');
  await eng.resume("step");
  const st = await next(["paused"]);
  assert.deepEqual([st.fn.replace(/\(.*/, ""), st.line], ["add", 7], "into add(), not into the vector's push_back or operator[]");
  await eng.resume("out");
  await next(["paused"]);
  for (let i = 0, s; i < 4; i++) { await eng.resume("step"); s = await next(["paused", "error"]); assert.deepEqual([s.file, s.frame], ["main.cpp", 0], JSON.stringify(s)); if (s.line === 20) break; }
  await eng.resume("continue");
  const end = await next(["error"]);
  assert.equal(end.signal, "SIGABRT");
  assert.match(text(), /hello3\.54251\n/);
  await eng.stop();
});

test("memory: new and delete are in the log with their lines, also the library's own", async () => {
  const code = `#include <string>
#include <vector>
struct Node { int v; Node *next; };
int main()
{
    Node *a = new Node{1, nullptr};
    a->next = new Node{2, nullptr};
    int *arr = new int[10];
    delete[] arr;
    std::string s(100, 'x');
    { std::vector<int> v(50); std::string t = s + s; }
    delete a;
    return 0;
}
`;
  reset();
  const b = await build(main(code), true);
  assert.equal(b.ok, true, b.log);
  await eng.start("run");
  assert.equal((await next(["exited", "error"])).code, 0);
  const st = heapState((await eng.heap()).events), left = st.blocks.filter((x) => !x.freed);
  assert.deepEqual(left.map((x) => [x.size, x.file, x.line]), [[16, "main.cpp", 7]], "only the second node is not freed");
  const by = perLine(st.blocks);
  assert.deepEqual([by.get("main.cpp:6").total, by.get("main.cpp:8").total], [16, 40]);
  assert.deepEqual(st.blocks.find((x) => x.line === 8).freed, { file: "main.cpp", line: 9 });
  assert.ok(!st.blocks.some((x) => x.twice));
  // paused: pointers and the picture
  await eng.start("continue", [{ file: "main.cpp", line: 12 }]);
  await next(["paused"]);
  const hp = await eng.heap(), snap = await eng.look(), list = pointers(snap, heapState(hp.events), main(code));
  assert.equal(list.find((p) => p.name === "a").target.line, 6);
  assert.equal(list.find((p) => p.name === "next" && p.target.kind === "block").target.line, 7);
  await eng.stop();
  // a program's own operator new and delete win, and are not counted twice
  const own = main("#include <cstdlib>\n#include <new>\nint n;\nvoid *operator new(std::size_t k) { n++; return std::malloc(k); }\nvoid operator delete(void *p) noexcept { std::free(p); }\nvoid operator delete(void *p, std::size_t) noexcept { std::free(p); }\nint main() { int *p = new int; delete p; return n; }\n");
  const o = await build(own, true);
  assert.equal(o.ok, true, o.log);
  reset();
  await eng.start("run");
  assert.equal((await next(["exited", "error"])).code, 1);
  const os = heapState((await eng.heap()).events);
  assert.deepEqual(os.blocks.map((x) => [!!x.freed, !!x.twice]), [[true, false]]);
});

test("without the C++ disk a .cpp file is told where to go", async () => {
  const plain = new GccEngine(vm, {});
  await plain.ready;
  const b = await plain.build(main("int main() {}\n"));
  assert.deepEqual([b.ok, b.diags.length], [false, 1]);
  assert.match(b.diags[0].msg, /page of its own/);
});
