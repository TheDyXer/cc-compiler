// The lines below have the shape of a real session (gdb 16.3 in the image); the names in them are made up.
import test from "node:test";
import assert from "node:assert/strict";
import { parseMi, miQuote } from "../src/mi.js";

test("prompt, plain result, token", () => {
  assert.deepEqual(parseMi("(gdb) "), { type: "prompt" });
  assert.deepEqual(parseMi("^done"), { type: "result", token: null, cls: "done", data: {} });
  assert.deepEqual(parseMi("12^running"), { type: "result", token: 12, cls: "running", data: {} });
});

test("error with quotes inside", () => {
  const r = parseMi('7^error,msg="No symbol \\"temps\\" in current context."');
  assert.equal(r.token, 7);
  assert.equal(r.cls, "error");
  assert.equal(r.data.msg, 'No symbol "temps" in current context.');
});

test("stream records", () => {
  assert.deepEqual(parseMi('~"9\\t        if (t[i] > best)\\n"'), { type: "console", text: "9\t        if (t[i] > best)\n" });
  assert.equal(parseMi('&"No source file named nosuch.c.\\n"').type, "log");
});

test("breakpoint hit: a tuple with a list of tuples", () => {
  const r = parseMi('*stopped,reason="breakpoint-hit",disp="keep",bkptno="1",frame={addr="0x0000aaaaaaaa0b04",func="scale",args=[{name="value",value="1"},{name="factor",value="0"}],file="scale.c",fullname="/home/user/project/scale.c",line="15",arch="aarch64"},thread-id="1",stopped-threads="all",core="0"');
  assert.equal(r.type, "exec");
  assert.equal(r.cls, "stopped");
  assert.equal(r.data.reason, "breakpoint-hit");
  assert.equal(r.data.frame.func, "scale");
  assert.deepEqual(r.data.frame.args, [{ name: "value", value: "1" }, { name: "factor", value: "0" }]);
  assert.equal(r.data.frame.line, "15");
  assert.equal(r.data["thread-id"], "1");
});

test("a list of name=value keeps the values", () => {
  const r = parseMi('^done,stack=[frame={level="0",func="average",line="42"},frame={level="1",func="main",line="15"}]');
  assert.deepEqual(r.data.stack.map((f) => f.func), ["average", "main"]);
  const c = parseMi('^done,numchild="1",children=[child={name="var6.*mean",exp="*mean",numchild="0",value="3.9525251667299724e-323",type="double",thread-id="1"}],has_more="0"');
  assert.equal(c.data.children[0].exp, "*mean");
  assert.equal(c.data.has_more, "0");
});

test("empty lists and tuples, lists of plain strings", () => {
  const r = parseMi('^done,stack-args=[frame={level="0",args=[]}],x={},groups=["i1","i2"]');
  assert.deepEqual(r.data["stack-args"][0].args, []);
  assert.deepEqual(r.data.x, {});
  assert.deepEqual(r.data.groups, ["i1", "i2"]);
});

test("notify, function-finished, exit", () => {
  assert.equal(parseMi('=thread-group-exited,id="i1",exit-code="0"').data["exit-code"], "0");
  assert.equal(parseMi('*stopped,reason="function-finished",frame={func="main",args=[],line="13"},gdb-result-var="$1",return-value="1",thread-id="1"').data["return-value"], "1");
  assert.deepEqual(parseMi('*stopped,reason="exited-normally"').data, { reason: "exited-normally" });
});

test("octal escapes are the bytes of UTF-8 text", () => {
  // char s[] = "árvíz" as gdb prints it
  assert.equal(parseMi('^done,value="\\"\\303\\241rv\\303\\255z\\""').data.value, '"árvíz"');
});

test("a line that is not MI is passed through", () => {
  assert.deepEqual(parseMi("hello from the program"), { type: "raw", text: "hello from the program" });
});

test("broken MI throws instead of guessing", () => {
  assert.throws(() => parseMi('^done,value="no end'), SyntaxError);
});

test("miQuote", () => {
  assert.equal(miQuote('s[0] == \'"\''), '"s[0] == \'\\"\'"');
  assert.equal(miQuote("a\\b"), '"a\\\\b"');
  assert.equal(miQuote("x\n-gdb-exit"), '"x -gdb-exit"', "a pasted line break cannot smuggle a second command to gdb");
});
