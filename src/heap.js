// What the heap tracker's log means (engine-gcc.js records it): the blocks of a run, what each line of code got,
// and which blocks no pointer reaches any more. Plain functions of the log, so a kept stop needs only its event count.

/** events: [{ op: 1 (a block is handed out) | 2 (given back), addr, size, file, line }], in the order they happened.
 *  Reads the first `upto`. Returns { blocks, live: Map(addr -> block index), now, peak, total }. A block:
 *  { id, addr, size, file, line, freed: { file, line } | null, twice: { file, line } | null }. */
export function heapState(events, upto = events.length) {
  const blocks = [], live = new Map(), gone = new Map();     // gone: addr -> the last block given back there
  let now = 0, peak = 0, total = 0;
  for (let i = 0; i < upto; i++) {
    const e = events[i];
    if (e.op === 1) {
      if (live.has(e.addr)) continue;            // the same block twice: the program's own strdup called malloc
      live.set(e.addr, blocks.length);
      blocks.push({ id: blocks.length, addr: e.addr, size: e.size, file: e.file, line: e.line, freed: null, twice: null });
      now += e.size; total += e.size;
      if (now > peak) peak = now;
    } else {
      const k = live.get(e.addr);
      if (k != null) {
        live.delete(e.addr); gone.set(e.addr, k);
        blocks[k].freed = { file: e.file, line: e.line };
        now -= blocks[k].size;
      } else if (gone.has(e.addr) && !blocks[gone.get(e.addr)].twice) blocks[gone.get(e.addr)].twice = { file: e.file, line: e.line };
      // any other address was never handed out by the tracker (the C library's own memory): not a double free
    }
  }
  return { blocks, live, now, peak, total };
}

/** Per line of code: Map("file:line" -> { file, line, now, total, calls }), now = bytes from it still in use. */
export function perLine(blocks) {
  const at = new Map();
  for (const b of blocks) {
    const key = b.file + ":" + b.line;
    if (!at.has(key)) at.set(key, { file: b.file, line: b.line, now: 0, total: 0, calls: 0 });
    const r = at.get(key);
    r.total += b.size; r.calls++;
    if (!b.freed) r.now += b.size;
  }
  return at;
}

export const NO_LOST = { maybe: new Set(), since: new Map(), seen: new Map() };
/** One reachability check at a stop `at` ({ file, line }): `unreached` = addresses of live blocks no pointer reaches,
 *  null: not checked at this stop (then nobody knows since when a block that is new has had none).
 *  A block counts as "no pointer left" once two checks in a row say so: a value just returned by a function sits only
 *  in a register until the line stores it. Its `since` is the last stop where it still had a pointer (or its
 *  malloc line). Returns the next { maybe, since: Map(block id -> { file, line } | null), seen }; `prev` is not changed. */
export function checkLost(prev, state, unreached, at) {
  const next = { maybe: new Set(), since: new Map(prev.since), seen: new Map(prev.seen) };
  if (!unreached) {
    for (const id of state.live.values()) if (!next.seen.has(id)) next.seen.set(id, null);
    return { ...next, maybe: prev.maybe };
  }
  for (const [addr, id] of state.live) {
    if (unreached.has(addr)) {
      if (prev.maybe.has(id) && !next.since.has(id)) { const w = prev.seen.has(id) ? prev.seen.get(id) : state.blocks[id]; next.since.set(id, w && { file: w.file, line: w.line }); }
      next.maybe.add(id);
    } else { next.seen.set(id, at); next.since.delete(id); }
  }
  return next;
}

/** 1234 -> "1.2 KB" */
export function bytes(n) {
  return n < 1024 ? `${n} B` : n < 1048576 ? `${(n / 1024).toFixed(1)} KB` : `${(n / 1048576).toFixed(1)} MB`;
}
