// The meaning of the heap tracker's log (src/heap.js), on hand-written logs whose answers are counted by hand.
import test from "node:test";
import assert from "node:assert/strict";
import { heapState, perLine, checkLost, NO_LOST, bytes } from "../src/heap.js";

const at = (file, line) => ({ file, line });
const got = (addr, size, line, file = "main.c") => ({ op: 1, addr, size, file, line });
const back = (addr, line, file = "main.c") => ({ op: 2, addr, size: 0, file, line });

test("a list of three, two given back: now, peak, total, and per line", () => {
  const ev = [got(0x100, 16, 7), got(0x200, 16, 7), got(0x300, 16, 7), got(0x400, 40, 12), back(0x100, 20), back(0x400, 21)];
  const s = heapState(ev);
  assert.deepEqual([s.now, s.peak, s.total, s.blocks.length, s.live.size], [32, 88, 88, 4, 2]);
  assert.deepEqual(s.blocks[0].freed, at("main.c", 20));
  assert.equal(s.blocks[1].freed, null);
  assert.deepEqual([...perLine(s.blocks).values()], [
    { file: "main.c", line: 7, now: 32, total: 48, calls: 3 },
    { file: "main.c", line: 12, now: 0, total: 40, calls: 1 },
  ]);
  // a kept stop reads only the events up to its moment
  const early = heapState(ev, 3);
  assert.deepEqual([early.now, early.total, early.blocks.length], [48, 48, 3]);
});

test("realloc gives the old block back and takes a new one; a double free is named, an unknown free is not", () => {
  const ev = [got(0x100, 10, 5), back(0x100, 6), got(0x180, 100, 6), back(0x180, 9), back(0x180, 10), back(0x999, 11)];
  const s = heapState(ev);
  assert.deepEqual(s.blocks.map((b) => [b.size, b.line, b.freed && b.freed.line]), [[10, 5, 6], [100, 6, 9]]);
  assert.deepEqual(s.blocks[1].twice, at("main.c", 10));
  assert.equal(s.blocks[0].twice, null);
  assert.deepEqual([s.now, s.peak], [0, 100]);
});

test("the same block recorded twice (the program's own strdup calls malloc) is one block", () => {
  const s = heapState([got(0x100, 6, 4), got(0x100, 6, 9), back(0x100, 10)]);
  assert.deepEqual([s.blocks.length, s.blocks[0].line, s.now, s.total], [1, 4, 0, 6]);
});

test("no pointer left: only after two checks in a row, since the last stop that still had one", () => {
  const ev = [got(0x100, 40, 3), got(0x200, 8, 8)];
  const s = heapState(ev);
  let l = checkLost(NO_LOST, s, new Set(), at("main.c", 4));                 // both reachable at line 4
  l = checkLost(l, s, new Set([0x100]), at("main.c", 5));                    // 0x100 unreached once: maybe a return value
  assert.equal(l.since.size, 0);
  l = checkLost(l, s, new Set([0x100, 0x200]), at("main.c", 6));
  assert.deepEqual([...l.since], [[0, at("main.c", 4)]]);                    // the pointer went away while line 4 ran
  const kept = l;
  l = checkLost(l, s, new Set([0x100, 0x200]), at("main.c", 7));
  assert.deepEqual(l.since.get(1), at("main.c", 5));
  let n = checkLost(NO_LOST, s, new Set([0x200]), at("main.c", 9));
  n = checkLost(n, s, new Set([0x200]), at("main.c", 10));
  assert.deepEqual(n.since.get(1), at("main.c", 8), "never reachable: since its malloc line");
  assert.equal(kept.since.size, 1, "an earlier result is not changed");
  // a value that only passed through a register: unreached once, then stored
  let r = checkLost(NO_LOST, s, new Set([0x200]), at("main.c", 9));
  r = checkLost(r, s, new Set(), at("main.c", 10));
  assert.equal(r.since.size, 0);
});

test("no pointer left: after stops without a check the place is not known, so none is named", () => {
  const ev = [got(0x100, 40, 3), got(0x200, 8, 8)], s = heapState(ev);
  let l = checkLost(NO_LOST, s, null, at("main.c", 4));                      // not checked here
  l = checkLost(l, s, new Set([0x100]), at("main.c", 5));
  l = checkLost(l, s, new Set([0x100]), at("main.c", 6));
  assert.deepEqual([...l.since], [[0, null]]);
  l = checkLost(l, s, null, at("main.c", 7));
  assert.deepEqual([...l.since], [[0, null]], "a stop without a check changes nothing that was found");
});

test("bytes reads well", () => {
  assert.deepEqual([bytes(0), bytes(1023), bytes(1536), bytes(3 * 1048576)], ["0 B", "1023 B", "1.5 KB", "3.0 MB"]);
});
