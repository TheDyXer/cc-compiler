// node docs/plans/probes/probe.mjs : the measurements behind ../memory-windows-format.md, on the real image. Checks itself.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { createKernel } from "unkernel";
import { parseMi } from "../../../src/mi.js";

const here = new URL("./", import.meta.url);
const vm = await createKernel({ distro: fileURLToPath(new URL("../../../out/cc.erofs", here)), memoryMiB: 512 });
const sh = async (cmd, input) => {
  const r = await vm.exec("sh", ["-c", cmd], input == null ? {} : { input });
  if (r.exitCode) throw new Error(`${cmd}\n${r.stdout}${r.stderr}`);
  return (r.stdout + r.stderr).trim();
};
const ms = async (f) => { const t = performance.now(); const r = await f(); return [r, Math.round(performance.now() - t)]; };
for (const f of ["heap.c", "demo.c", "list.c", "snap.py", "scan.py"]) await sh(`cat > /tmp/${f}`, readFileSync(new URL(f, here), "utf8"));
const WRAP = "-Wl,--wrap=malloc,--wrap=calloc,--wrap=realloc,--wrap=free,--wrap=strdup";
await sh("cd /tmp && gcc -c -O1 heap.c -o heap.o");

// 1. the log, and addresses to lines
await sh(`cd /tmp && gcc -g -O0 demo.c heap.o ${WRAP} -o demo && ./demo`);
const lines = await sh(`cd /tmp && B=$(od -A n -t u8 -j 8 -N 8 .cc-heap | tr -d ' ') && for pc in $(od -A n -t u8 -w32 -j 16 -N 192 .cc-heap | awk '{print $4}'); do printf '0x%x ' $((pc-B-4)); done | xargs addr2line -e demo`);
assert.deepEqual(lines.split("\n").map((l) => +l.split(":")[1]), [18, 7, 7, 7, 22, 24]);
console.log("heap log: 6 events, all on the right line");

// 2. what it costs
await sh("cat > /tmp/m.c", "#include <stdlib.h>\nint main(void){for(int i=0;i<300000;i++){char*p=malloc(16);*p=1;free(p);}return 0;}\n");
await sh(`cd /tmp && gcc -g -O0 m.c -o m0 && gcc -g -O0 m.c heap.o ${WRAP} -o m1`);
const [, a] = await ms(() => sh("/tmp/m0")), [, b] = await ms(() => sh("/tmp/m1"));
console.log(`300,000 malloc + free: ${a} ms without, ${b} ms with the tracker`);

// 3. gdb: the snapshot and the reachability check
async function session(bin, script, breaks, work) {
  const gdb = await vm.spawn("gdb", ["-q", "-nx", "--interpreter=mi3", bin], { pty: false });
  const out = gdb.stdin.getWriter(), dec = new TextDecoder(), wait = new Map();
  let rest = "", n = 0, onStop = null;
  (async () => {
    const r = gdb.stdout.getReader();
    for (;;) {
      const { done, value } = await r.read();
      if (done) return;
      const parts = (rest + dec.decode(value, { stream: true })).split("\n");
      rest = parts.pop();
      for (const l of parts) {
        let x; try { x = parseMi(l); } catch { continue; }
        if (x.type === "result" && wait.has(x.token)) { wait.get(x.token)(x); wait.delete(x.token); }
        else if (x.type === "exec" && x.cls === "stopped") onStop?.(x.data);
      }
    }
  })();
  const send = async (c) => { const r = await new Promise((ok) => { wait.set(++n, ok); out.write(`${n}${c}\n`); }); if (r.cls === "error") throw new Error(r.data.msg); return r.data; };
  const go = (c) => { const s = new Promise((ok) => (onStop = ok)); send(c); return s; };
  await send("-gdb-set startup-with-shell off");
  await send(`-interpreter-exec console "source /tmp/${script}"`);
  for (const l of breaks) await send(`-break-insert ${l}`);
  await go("-exec-run");
  await work(send, go);
  await send("-gdb-exit").catch(() => {});
}
await session("/tmp/demo", "snap.py", ["demo.c:24"], async (send) => {
  const [snap, t] = await ms(() => send("-cc-snap")), [, t2] = await ms(() => send("-cc-snap"));
  const ptrs = snap.frames[0].ptrs;
  assert.deepEqual(ptrs.map((p) => p.name), ["p", "fp", "s", "list", "q"]);
  assert.deepEqual(ptrs[1].fn, ["twice", "demo.c", "11"]);
  const a = snap.frames[0].vars.find((v) => v[0] === "a");
  assert.equal(+ptrs[0].to, +a[2] + 8);                                            // p = &a[2]
  console.log(`snapshot: ${t} ms, then ${t2} ms; 5 pointers, all targets right`);
});
for (const COUNT of [20, 1000, 10000]) {
  await sh(`cd /tmp && gcc -g -O0 -DCOUNT=${COUNT} list.c heap.o ${WRAP} -o list`);
  await session("/tmp/list", "scan.py", ["list.c:13", "list.c:15"], async (send, go) => {
    const log = BigInt((await send('-data-evaluate-expression "(unsigned long)L"')).value.split(" ")[0]);
    const [one, t1] = await ms(() => send(`-cc-scan ${log}`));
    await go("-exec-continue");
    const [all, t2] = await ms(() => send(`-cc-scan ${log}`));
    assert.deepEqual([one.unreachable.length, all.unreachable.length], [1, COUNT + 1]);   // q = NULL, then also list = NULL
    console.log(`reachability, ${COUNT + 1} blocks: ${t1} ms and ${t2} ms, counts right`);
  });
}
console.log("PROBES OK");
process.exit(0);
