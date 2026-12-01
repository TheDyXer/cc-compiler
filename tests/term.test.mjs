import test from "node:test";
import assert from "node:assert/strict";
import { TermBuffer } from "../src/term.js";

// the panel as plain text: finished lines, then the current line
function screen() {
  const s = { done: "", cur: "", clears: 0 };
  const t = new TermBuffer({ append: (x) => { s.done += x; }, line: (x) => { s.cur = x; }, clear: () => { s.done = ""; s.cur = ""; s.clears++; } });
  return { t, text: () => s.done + s.cur, s };
}

test("plain lines, with the terminal's \\r\\n", () => {
  const { t, text } = screen();
  t.write("one\r\ntwo\r\n");
  t.write("thr"); t.write("ee");
  assert.equal(text(), "one\ntwo\nthree");
});

test("\\r goes back to the start of the line: a progress counter overwrites itself", () => {
  const { t, text } = screen();
  t.write("10%\r20%\r100%\n");
  assert.equal(text(), "100%\n");
  t.write("long text\rab");
  assert.equal(text(), "100%\nabng text");
});

test("the echo of Ctrl+D (^D and two backspaces) is written over by what comes next", () => {
  const { t, text } = screen();
  t.write("Number: ^D\b\bno input\r\n");
  assert.equal(text(), "Number: no input\n");
});

test("colours are dropped, the text stays", () => {
  const { t, text } = screen();
  t.write("\x1b[1;31merror\x1b[0m: bad\r\n");
  assert.equal(text(), "error: bad\n");
});

test("clear screen empties the panel (system(\"clear\") sends home + erase)", () => {
  const { t, text, s } = screen();
  t.write("old\r\nstuff");
  t.write("\x1b[H\x1b[2Jnew");
  assert.equal(text(), "new");
  assert.equal(s.clears, 1);
  t.write("\x1b[3J");
  assert.equal(text(), "");
});

test("an escape sequence split between two chunks is still one sequence", () => {
  const { t, text } = screen();
  t.write("a\x1b[3");
  assert.equal(text(), "a");
  t.write("1mb\x1b");
  t.write("[0mc\n");
  assert.equal(text(), "abc\n");
});

test("erase to end of line, tabs, bell, window title", () => {
  const { t, text } = screen();
  t.write("abcdef\r\x1b[Kxy\n");
  assert.equal(text(), "xy\n");
  t.write("a\tb\x07\n");
  assert.equal(text(), "xy\na       b\n");
  t.write("\x1b]0;my title\x07shown\n");
  assert.equal(text(), "xy\na       b\nshown\n");
});

test("clear() from the page", () => {
  const { t, text } = screen();
  t.write("x\ny");
  t.clear();
  t.write("z");
  assert.equal(text(), "z");
});
