// Hints (src/hint.js): the code goes to this computer only, and an answer stays a hint whatever the model sends.
import test from "node:test";
import assert from "node:assert/strict";
import { local, messages, clip } from "../src/hint.js";

test("only an address on this computer is taken", () => {
  assert.equal(local("http://127.0.0.1:1234"), "http://127.0.0.1:1234");
  assert.equal(local("localhost:11434"), "http://localhost:11434");
  assert.equal(local("http://localhost:1234/v1/chat"), "http://localhost:1234");
  for (const bad of ["http://192.168.1.5:1234", "https://api.openai.com", "http://127.0.0.1.evil.com", "http://localhost@evil.com", "http://evil.com/#127.0.0.1", "", "file:///x"]) {
    assert.throws(() => local(bad), /on this computer/, bad);
  }
});

test("the model gets the task, every file with line numbers, gcc's messages and the question; old code is not sent again", () => {
  const said = [{ role: "user", content: "Why?" }, { role: "assistant", content: "Because." }];
  const m = messages("Print 1", [{ name: "main.c", text: "int x;\nint y;" }, { name: "a.h", text: "int z;" }], [{ file: "main.c", line: 2, sev: "error", msg: "oops" }], "What now?", said);
  assert.deepEqual(m.map((x) => x.role), ["system", "user", "assistant", "user"]);
  assert.match(m.at(-1).content, /--- main\.c\n1 {2}int x;\n2 {2}int y;\n--- a\.h\n1 {2}int z;[\s\S]*main\.c:2: error: oops[\s\S]*TASK\nPrint 1[\s\S]*What now\?/);
  assert.equal(messages("t", [], [], "", Array(20).fill(said[0])).length, 8, "only the last few are kept");
});

test("a short hint is shown as it is, with its tiny line of code", () => {
  assert.deepEqual(clip("Line 5 divides two int values.\n```c\ndouble avg;\n```\nTry it."),
    { parts: [{ code: false, text: "Line 5 divides two int values." }, { code: true, text: "double avg;" }, { code: false, text: "Try it." }], full: false });
});

test("a finished program is cut after three lines, with and without a fence, also while it is still coming", () => {
  const program = "#include <stdio.h>\nint main(void)\n{\n    int a;\n    scanf(\"%d\", &a);\n    return 0;\n}";
  for (const text of ["Here:\n```c\n" + program + "\n```", "Here:\n```c\n" + program, program.replace("int main(void)\n", "int main(void) {\n")]) {
    const { parts, full } = clip(text);
    assert.equal(full, true);
    assert.equal(parts.filter((p) => p.code).flatMap((p) => p.text.split("\n")).length, 3, text);
    assert.ok(!JSON.stringify(parts).includes("return 0"));
  }
  assert.equal(clip("a;\ntext\nb;\ntext\nc;\ntext\nd;").full, true, "counted over the whole answer");
  assert.deepEqual(clip("Look at\n```"), { parts: [{ code: false, text: "Look at" }], full: false });
});

test("thinking is not shown, long talk is cut", () => {
  assert.deepEqual(clip("<think>The answer is int x = 5;</think>\nCheck line 3."), { parts: [{ code: false, text: "Check line 3." }], full: false });
  assert.deepEqual(clip("<think>still at it"), { parts: [], full: false });
  const long = clip("word ".repeat(500));
  assert.deepEqual([long.full, long.parts[0].text.length <= 700], [true, true]);
});
