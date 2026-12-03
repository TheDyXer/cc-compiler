// Builds out/cpp.erofs: what C++ needs on top of out/cc.erofs (g++, cc1plus, the headers and libraries of libstdc++). A
// disk of its own, so a visitor of the C page does not download any of it. The guest mounts it at /opt/cpp and links it
// into place (CPP_SETUP in src/engine-gcc.js).
//   1. the guest fetches the two packages, of the same version as the gcc in cc.erofs, and tars their files, the ones a
//      Build reads first (image/hot-cpp.txt)
//   2. mkfs.erofs packs the tar (image/mkfs, as in image/build.mjs)
//   3. a Build and a Debug of a C++ program show how far into it they read: the page fetches that much ahead, in one request.
//      image/cpp.json keeps that mark and the package list
// Usage: node image/cpp.mjs            (needs internet for Alpine's packages; about 2 minutes)
//        node image/cpp.mjs measure    (step 3 alone)
import { createKernel, fetchDistro, directBackend, nodeFs, F_RO } from "unkernel";
import { execFileSync } from "node:child_process";
import { closeSync, fstatSync, mkdirSync, openSync, readFileSync, readSync, rmSync, statSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { GccEngine, DEFAULT_CPP_FLAGS, READY, READY_DIR, optionsFor } from "../src/engine-gcc.js";
import { CPP_EXAMPLES } from "../src/examples.js";

const root = fileURLToPath(new URL("../", import.meta.url));
const out = root + "out/", img = out + "cpp.erofs", MiB = 1048576;
mkdirSync(out, { recursive: true });
const text = (p) => readFileSync(root + p, "utf8").replace(/\r\n/g, "\n");
const version = /^gcc-(\S+) /m.exec(text("image/packages.txt"))[1];
const t0 = Date.now(), log = (s) => console.log(`[${((Date.now() - t0) / 1000).toFixed(0)}s] ${s}`);
let packages = JSON.parse(text("image/cpp.json")).packages;

if (process.argv[2] !== "measure") {
  const vm = await createKernel({ distro: await fetchDistro("alpine"), net: directBackend(), memoryMiB: 2048, mounts: { "/out": { fs: nodeFs(out), requestTimeout: 0 } } });
  const sh = async (cmd, input) => {
    log("$ " + cmd.split("\n")[0]);
    const r = await vm.exec("sh", ["-ec", cmd], { user: "root", cwd: "/", input });
    if (r.exitCode !== 0) throw new Error(`failed (${r.exitCode}): ${cmd}\n${r.stdout}${r.stderr}`);
    return r.stdout;
  };
  try {
    await sh(`apk add --no-cache g++=${version} libstdc++-dev=${version} tar >/dev/null`);
    packages = (await sh("apk list -I 2>/dev/null | grep -E '^(g\\+\\+|libstdc\\+\\+-dev)-[0-9]' | sort")).trim().split("\n");
    if (packages.length !== 2) throw new Error("the two packages are not there: " + packages);
    await sh("cat > /tmp/hot", text("image/hot-cpp.txt").split("\n").filter((l) => l && !l.startsWith("#")).join("\n") + "\n");
    // the C library whose headers go into the precompiled ones must be the one of cc.erofs
    const musl = /^musl-dev-(\S+) /m.exec(text("image/packages.txt"))[1];
    if (!(await sh("apk list -I musl-dev 2>/dev/null")).includes(`musl-dev-${musl} `)) throw new Error(`the guest's musl-dev is not ${musl}: build cc.erofs again first`);
    for (const h of READY) {
      const path = `/build/${READY_DIR}/${h}.h`;
      await sh(`mkdir -p /build/${READY_DIR} && cat > ${path}`, `#include <${h}>\n`);
      await sh(`g++ ${optionsFor("x.cpp", DEFAULT_CPP_FLAGS).join(" ")} -w -x c++-header ${path} -o ${path}.gch`);
    }
    // the four names of the g++ driver are one file; a link to the shared library is made by the guest itself
    await sh(`apk info -L g++ libstdc++-dev | grep '^usr/' | grep -vE '^usr/bin/(c\\+\\+|aarch64-)|libstdc\\+\\+\\.so$' | sort > /tmp/all
      mkdir -p /build && cd / && tar -cf - -T /tmp/all | tar -C /build -xf -
      cd /build && find . -mindepth 1 -type d | sort > /tmp/dirs
      while read -r p; do [ -f "$p" ] && echo "./$p"; done < /tmp/hot | awk '!s[$0]++' > /tmp/first
      find . -mindepth 1 ! -type d | sort | grep -vxFf /tmp/first > /tmp/rest
      cat /tmp/dirs /tmp/first /tmp/rest > /tmp/order; wc -l < /tmp/first
      rm -f /out/cpp.tar && tar -C /build --no-recursion --numeric-owner -cf /out/cpp.tar -T /tmp/order`);
  } finally {
    vm.write("poweroff\n");
    await Promise.race([vm.exited, new Promise((r) => setTimeout(r, 15000))]);
  }
  const wsl = process.platform === "win32";
  const lx = (p) => (wsl ? p.replaceAll("\\", "/").replace(/^([A-Za-z]):\//, (_, d) => `/mnt/${d.toLowerCase()}/`) : p);
  const bash = (cmd) => execFileSync(wsl ? "wsl" : "bash", wsl ? ["-d", "Ubuntu", "--", "bash", "-lc", cmd] : ["-lc", cmd], { stdio: ["ignore", "pipe", "pipe"] }).toString().trim();
  const o = lx(out), mkfs = bash(`bash '${lx(root)}image/mkfs/build-mkfs.sh' '${o}tools'`).split("\n").pop();
  rmSync(img, { force: true });
  const pack = (front) => `'${mkfs}' --quiet --tar=f -zzstd,level=15 -C131072 -Efragments --sort=tar --MZ --MZ-front=${front} -L cccpp '${o}cpp.erofs' '${o}cpp.tar'`;
  try { bash(pack(1)); }
  catch (e) {
    const need = /the metazone needs (\d+) blocks/.exec(String(e.stderr));
    if (!need) throw new Error("mkfs.erofs failed: " + String(e.stderr).slice(-600));
    rmSync(img, { force: true });
    bash(pack(need[1]));
  }
  rmSync(out + "cpp.tar");
  log(`out/cpp.erofs ${(statSync(img).size / MiB).toFixed(1)} MiB`);
}

// ---- how far do a Build, a Run and a Debug read? ----
const fd = openSync(img, "r"), size = fstatSync(fd).size, reads = [];
const disk = {
  size, readOnly: true, flags: F_RO,
  read(off, views) { let at = off; for (const v of views) { readSync(fd, v, 0, v.length, at); at += v.length; } reads.push([off, at - off]); },
  write() { throw new Error("the image is read-only"); },
};
const vm = await createKernel({ distro: out + "cc.erofs", disks: [disk], memoryMiB: 768 });
let waiter = null;
const eng = new GccEngine(vm, { state: (s) => { if (waiter && waiter.want.includes(s.state)) { const w = waiter; waiter = null; w.ok(s); } } }, { cpp: true });
const state = (...want) => new Promise((ok) => { waiter = { want, ok }; });
try {
  await eng.ready;
  // what most visits do; the other ready-made headers are fetched when they are used
  for (const x of [CPP_EXAMPLES[0]]) {
    const t = Date.now(), b = await eng.build(x.files, DEFAULT_CPP_FLAGS);
    if (!b.ok) throw new Error(`the example ${x.id} does not build:\n${b.log}`);
    log(`${x.id}: built in ${Date.now() - t} ms`);
  }
  let s = state("paused", "exited", "error"); await eng.start("step");
  if ((await s).state !== "paused") throw new Error("the debugger does not stop in main");
  await eng.vars(0);
} finally {
  await eng.stop();
  vm.write("poweroff\n");
  await Promise.race([vm.exited, new Promise((r) => setTimeout(r, 8000))]);
}
closeSync(fd);
let end = 0, stray = 0;
for (const [off, len] of reads.sort((a, b) => a[0] - b[0])) if (off > end + MiB) stray += len; else end = Math.max(end, off + len);
const prefetch = Math.min(size, Math.ceil((end + 262144) / MiB) * MiB);
log(`the examples read ${(reads.reduce((n, r) => n + r[1], 0) / MiB).toFixed(1)} MiB: the first ${(end / MiB).toFixed(1)} MiB and ${(stray / MiB).toFixed(1)} MiB elsewhere, of ${(size / MiB).toFixed(1)}`);
writeFileSync(root + "image/cpp.json", JSON.stringify({ prefetch, packages }, null, 2) + "\n");
process.exit(0);
