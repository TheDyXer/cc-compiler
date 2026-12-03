// Hints (src/hint.js): the code goes to this computer only, and an answer stays a hint whatever the model sends.
import test from "node:test";
import assert from "node:assert/strict";
import { local, models, messages, clip } from "../src/hint.js";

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

test("models that Ollama passes on to its cloud are not offered", async () => {
  const fetch = globalThis.fetch;
  globalThis.fetch = async () => Response.json({ data: ["gpt-oss:120b-cloud", "clef:cloud", "nomic-embed-text", "qwen3:8b", "cloudy:7b"].map((id) => ({ id })) });
  try { assert.deepEqual(await models("http://127.0.0.1:11434"), ["qwen3:8b", "cloudy:7b"]); } finally { globalThis.fetch = fetch; }
});

test("on the C++ page the model is a C++ tutor", () => {
  assert.match(messages("t", [], [], "", [], "C++")[0].content, /kind C\+\+ tutor/);
  assert.match(messages("t", [], [], "")[0].content, /kind C tutor/);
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

test("a program in disguise is cut too: comments after the lines, a list, backticks, all in one line", () => {
  const lines = ["int main(void) {", "    int a, b;", "    scanf(\"%d %d\", &a, &b);", "    if (a > b)", "        printf(\"%d\", a);", "    else", "        printf(\"%d\", b);", "    return 0;", "}"];
  for (const text of [lines.map((l) => l + " // why").join("\n"), lines.map((l) => l + " /* why */").join("\n"), lines.map((l) => "- `" + l.trim() + "`").join("\n"),
    lines.map((l, i) => `${i + 1}. ${l}`).join("\n"), lines.join(" "), "Write `" + lines.join(" ") + "` and you are done."]) {
    const { parts, full } = clip(text);
    assert.equal(full, true, text);
    assert.ok(!JSON.stringify(parts).includes("return 0"), text);
  }
});

test("talk about code is not cut", () => {
  for (const text of ["Your loop is `for (int i = 0; i < n; i++)`. What is i the first time?", "You read a with scanf; you never read b.", "1. Look at line 3.\n2. What is `x` there?\n3. Why?\n4. And then?"]) assert.deepEqual([clip(text).full, clip(text).parts.length, clip(text).parts[0].code], [false, 1, false], text);
  assert.equal(clip("```c\nfor (int i = 0; i < n; i++)\n    sum += t[i];\n```").full, false, "the brackets of a for hold no statements of their own");
});
