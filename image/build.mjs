// Builds out/cc.erofs: unkernel's Alpine image plus gcc, gdb and make, laid out for a fast first visit.
//   1. the guest itself stages the new root (it is the only aarch64 Alpine at hand) and tars it to out/root.tar,
//      the files a boot, a first Build and a first Debug read (image/hot-*.txt) first
//   2. mkfs.erofs (image/mkfs/build-mkfs.sh, in WSL on Windows) packs the tar with zstd, keeping that order
//   3. the new image is booted here and driven through a Build and a Debug, to see how far into it they read;
//      those two marks go into the image's header, and the page's loader fetches up to them in two requests
//      instead of a hundred small ones
// Usage: node image/build.mjs              (needs internet for Alpine's packages; about 3 minutes)
//        CC_LEVEL=3 node image/build.mjs   (quick, larger image, for trying things)
//        node image/build.mjs measure      (step 3 alone, on the image that is there)
import { createKernel, fetchDistro, directBackend, nodeFs, F_RO } from "unkernel";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { closeSync, copyFileSync, fstatSync, mkdirSync, openSync, readFileSync, readSync, rmSync, statSync, writeSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { GccEngine } from "../src/engine-gcc.js";
import { EXAMPLES } from "../src/examples.js";

const root = fileURLToPath(new URL("../", import.meta.url));
const out = root + "out/", img = out + "cc.erofs";
mkdirSync(out, { recursive: true });
const PACKAGES = "gcc musl-dev gdb make";
const MiB = 1048576;
const t0 = Date.now();
const log = (s) => console.log(`[${((Date.now() - t0) / 1000).toFixed(0)}s] ${s}`);
const text = (p) => readFileSync(root + p, "utf8").replace(/\r\n/g, "\n");
const hot = ["boot", "gcc", "gdb"].flatMap((n) => text(`image/hot-${n}.txt`).split("\n").filter((l) => l && !l.startsWith("#")));

if (process.argv[2] !== "measure") {
  // ---- 1. stage and tar, inside the guest ----
  const vm = await createKernel({
    distro: await fetchDistro("alpine"), net: directBackend(), memoryMiB: 3072,   // the new root sits in the guest's RAM
    mounts: { "/out": { fs: nodeFs(out), requestTimeout: 0 }, "/extra": { fs: nodeFs(root + "image/rootfs"), readOnly: true } },
  });
  const sh = async (cmd, input) => {
    log("$ " + cmd.split("\n")[0]);
    const r = await vm.exec("sh", ["-ec", cmd], { user: "root", cwd: "/", input });
    const said = (r.stdout + r.stderr).trimEnd();
    if (said) console.log(said.split("\n").slice(-12).join("\n"));
    if (r.exitCode !== 0) throw new Error(`failed (${r.exitCode}): ${cmd}`);
    return r.stdout;
  };
  let first;
  try {
    // the pristine distro tree, without unkernel's own layer (the base puts that on top again at every boot)
    await sh("mkdir /build && cp -a /run/kw-lower/kw/distro /build/root");
    await sh(`apk --root /build/root --no-cache add ${PACKAGES} 2>&1 | tail -2`);
    await sh("cp -r /extra/. /build/root/ && chmod 755 /build/root/usr/local/bin/cls /build/root/usr/local/bin/pause");
    await sh("cd /build/root && rm -rf var/cache/apk/* usr/share/man usr/share/doc usr/share/info usr/lib/python3*/test usr/lib/python3*/ensurepip usr/lib/python3*/idlelib usr/lib/python3*/tkinter; du -sh .");
    await sh("apk --root /build/root list -I 2>/dev/null | sort > /out/packages.txt; wc -l < /out/packages.txt");
    copyFileSync(out + "packages.txt", root + "image/packages.txt");      // in the repository: the site build reads it, also next to a downloaded image
    // The tar's order is the image's order: every directory (no data, but each must exist before its files), the
    // hot files as listed, then the rest by name. A listed file this root does not have is skipped.
    await sh("cat > /tmp/hot.list", hot.map((p) => "./" + p).join("\n") + "\n");
    first = +(await sh(`cd /build/root
      find . -mindepth 1 -type d | sort > /tmp/dirs
      while read -r p; do [ -f "$p" ] && [ ! -L "$p" ] && echo "$p"; done < /tmp/hot.list | awk '!s[$0]++' > /tmp/hot
      find . -mindepth 1 ! -type d | sort | grep -vxFf /tmp/hot > /tmp/rest
      cat /tmp/dirs /tmp/hot /tmp/rest > /tmp/order
      n=0; while read -r p; do [ -s "$p" ] && n=$((n + 1)); done < /tmp/hot; echo $n`)).trim().split("\n").pop();
    await sh("apk --no-cache add tar >/dev/null && rm -f /out/root.tar && tar -C /build/root --no-recursion --numeric-owner --xattrs -cf /out/root.tar -T /tmp/order && ls -la /out/root.tar");
  } finally {
    vm.write("poweroff\n");
    await Promise.race([vm.exited, new Promise((r) => setTimeout(r, 15000))]);
  }

  // ---- 2. pack, on Linux ----
  const wsl = process.platform === "win32";
  const lx = (p) => (wsl ? p.replaceAll("\\", "/").replace(/^([A-Za-z]):\//, (_, d) => `/mnt/${d.toLowerCase()}/`) : p);
  const bash = (cmd) => execFileSync(wsl ? "wsl" : "bash", wsl ? ["-d", "Ubuntu", "--", "bash", "-lc", cmd] : ["-lc", cmd], { stdio: ["ignore", "pipe", "pipe"] }).toString().trim();
  const o = lx(out);
  const mkfs = bash(`bash '${lx(root)}image/mkfs/build-mkfs.sh' '${o}tools'`).split("\n").pop();
  // zstd: the only compression this kernel reads. 128 KiB clusters + fragments: unkernel's own choice for its images.
  // --sort=tar: data in the tar's order; --nofrag-first: the hot files keep their tails with them; --MZ: all inodes
  // and directories in one zone, and --MZ-front puts that zone before the data (it takes the size as a number, which
  // mkfs names when 1 block is not enough: unkernel's own two-pass way, guest/lib/image.sh).
  const pack = (front) => `'${mkfs}' --quiet --tar=f -zzstd,level=${process.env.CC_LEVEL || "15"} -C131072 -Efragments --sort=tar --nofrag-first=${first} --MZ --MZ-front=${front} -L kwroot '${o}cc.erofs' '${o}root.tar'`;
  rmSync(img, { force: true });
  try { bash(pack(1)); }
  catch (e) {
    const need = /the metazone needs (\d+) blocks/.exec(String(e.stderr));
    if (!need) throw new Error("mkfs.erofs failed: " + String(e.stderr).slice(-600));
    rmSync(img, { force: true });
    bash(pack(need[1]));
  }
  rmSync(out + "root.tar");
  log(`out/cc.erofs ${(statSync(img).size / MiB).toFixed(1)} MiB, ${first} hot files first`);
}

// ---- 3. how far do a Build and a Debug read? ----
// a disk that notes every read; the kernel's probes of the device's very end are not part of any file
const fd = openSync(img, "r+"), size = fstatSync(fd).size;
if (readFileSync(img, { encoding: null }).subarray(0, 8).toString("latin1") === "KWDISTRO") writeSync(fd, Buffer.alloc(1024), 0, 1024, 0);      // measure without an old header
const reads = [];
const disk = {
  size, readOnly: true, flags: F_RO,
  read(off, views) { let at = off; for (const v of views) { readSync(fd, v, 0, v.length, at); at += v.length; } reads.push([off, at - off]); },
  write() { throw new Error("the image is read-only"); },
};
const vm = await createKernel({ distro: disk, memoryMiB: 512 });
let waiter = null;
const eng = new GccEngine(vm, { state: (s) => { if (waiter && waiter.want.includes(s.state)) { const w = waiter; waiter = null; w.ok(s); } } });
const state = (...want) => new Promise((ok) => { waiter = { want, ok }; });
const files = EXAMPLES.find((e) => e.id === "bug").files;        // main.c, week.c, week.h
// How far the reads go from the image's start without a gap of 2 MiB: the hot files lie there, one after the
// other. A read beyond that is a file the lists miss (or the kernel's probe of the device's end); the page
// fetches such a piece by itself, so it must not stretch the mark.
const mark = () => {
  let end = 0, stray = 0;
  for (const [off, len] of reads.slice().sort((a, b) => a[0] - b[0])) {
    if (off > end + 2 * MiB) stray += len; else end = Math.max(end, off + len);
  }
  return { end, stray, bytes: reads.reduce((n, r) => n + r[1], 0) };
};
let build, debug;
try {
  await eng.ready;
  if (!(await eng.build(files)).ok) throw new Error("the new image does not build the test program");
  let s = state("exited", "error"); await eng.start("run"); if ((await s).state !== "exited") throw new Error("the test program does not run");
  build = mark();
  s = state("paused", "exited", "error"); await eng.start("continue", [{ file: "week.c", line: 5 }]);
  if ((await s).state !== "paused") throw new Error("the debugger does not stop at the breakpoint");
  await eng.stack(); await eng.vars(0); await eng.vars(1); await eng.watch("n * 2");
  s = state("paused"); await eng.resume("step"); await s;
  s = state("paused"); await eng.resume("out"); await s;
  await eng.setBreakpoints([]);
  s = state("exited", "error"); await eng.resume("continue"); if ((await s).state !== "exited") throw new Error("the debugged program did not finish");
  debug = mark();
} finally {
  await eng.stop();
  vm.write("poweroff\n");
  await Promise.race([vm.exited, new Promise((r) => setTimeout(r, 8000))]);
}
if (process.env.CC_MAP) {      // where in the image the reads fall, per 2 MiB: the picture behind the two marks
  const per = 2 * MiB, map = new Map();
  for (const [off, len] of reads) map.set(Math.floor(off / per), (map.get(Math.floor(off / per)) || 0) + len);
  console.log([...map].sort((a, b) => a[0] - b[0]).map(([k, n]) => `${String(k * 2).padStart(3)} MiB ${"#".repeat(Math.ceil(n / per * 40))} ${(n / 1024).toFixed(0)} KiB`).join("\n"));
}
// the marks, rounded up to 1 MiB with a chunk to spare, as unkernel does for its images
const up = (n) => Math.min(size, Math.ceil((n + 262144) / MiB) * MiB);
const prefetch = up(build.end), background = up(debug.end);
const mib = (n) => (n / MiB).toFixed(1);
log(`a Build reads ${mib(build.bytes)} MiB: the first ${mib(build.end)} MiB of the image and ${mib(build.stray)} MiB elsewhere; with a Debug ${mib(debug.bytes)} MiB: the first ${mib(debug.end)} MiB and ${mib(debug.stray)} MiB elsewhere (image ${mib(size)} MiB)`);
if (debug.stray > 4 * MiB || debug.end > debug.bytes * 1.5) console.log("WARNING: image/hot-*.txt no longer match what is read: record them again (node image/trace.mjs), then rebuild");

// unkernel's distro header in the image's first 1024 bytes (free in erofs): "KWDISTRO", version 1, header length,
// image size, prefetch, distro name (32 bytes), image id (64), and the end of the background fetch (js: distro.ts)
const id = "cc-" + createHash("sha256").update(text("image/packages.txt")).update(hot.join("\n")).digest("hex").slice(0, 16);
const head = Buffer.alloc(136);
head.write("KWDISTRO", 0, "latin1");
head.writeUInt32LE(1, 8); head.writeUInt32LE(136, 12);
head.writeBigUInt64LE(BigInt(size), 16); head.writeBigUInt64LE(BigInt(prefetch), 24);
head.write("alpine", 32, "latin1"); head.write(id, 64, "latin1");
head.writeBigUInt64LE(BigInt(background > prefetch ? background : 0), 128);
const start = Buffer.alloc(1024);
readSync(fd, start, 0, 1024, 0);
if (start.some((b) => b)) throw new Error("the first 1024 bytes of the image are not free for the header");
writeSync(fd, head, 0, head.length, 0);
closeSync(fd);
log(`header: fetch ${prefetch / MiB} MiB at once, then up to ${background / MiB} MiB in the background; image id ${id}`);
process.exit(0);
