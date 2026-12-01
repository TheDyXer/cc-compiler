// Records which files of the image a first Build and a first Debug read, in that order:
//   image/hot-gcc.txt   these follow the boot files in the image; the page fetches up to their end in one request
//   image/hot-gdb.txt   then these, fetched in the background once the compiler is ready
// The lists hold paths, not offsets, so they stay right when the image is rebuilt; record them again when the
// packages change:  node image/trace.mjs   (needs out/cc.erofs, and internet to fetch strace)
import { createKernel, directBackend } from "unkernel";
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { EXAMPLES } from "../src/examples.js";

const root = fileURLToPath(new URL("../", import.meta.url));
const read = (p) => readFileSync(root + p, "utf8").replace(/\r\n/g, "\n");
const vm = await createKernel({ distro: root + "out/cc.erofs", net: directBackend(), memoryMiB: 1024 });
const exec = async (script, args = [], input) => {
  const r = await vm.exec("sh", ["-c", script, "sh", ...args], { user: "root", cwd: "/work", input });
  if (r.exitCode !== 0) throw new Error(`failed (${r.exitCode}): ${script}\n${(r.stderr || r.stdout).slice(-800)}`);
  return r.stdout;
};
// The files of a trace, in the order of their first use: every openat() and execve() that did not fail, symlinks
// followed, only regular files that the image holds (temporary and virtual file systems are left out).
const FILES = `grep -E '(openat|execve)\\(' "$1" | grep -v '= -1 ' | sed -n 's/^[0-9]* *[a-z]*(\\(AT_FDCWD, \\)\\{0,1\\}"\\([^"]*\\)".*/\\2/p' | awk '!s[$0]++' | while read -r p; do r=$(readlink -f "$p" 2>/dev/null) || continue; case "$r" in /tmp/*|/proc/*|/sys/*|/dev/*|/run/*|/work/*|/home/*) continue;; esac; [ -f "$r" ] && echo "\${r#/}"; done | awk '!s[$0]++'`;
const files = async (trace) => (await exec(FILES, [trace])).trim().split("\n").filter(Boolean);

try {
  await vm.exec("mkdir", ["-p", "/work"], { user: "root" });
  console.log((await exec("apk --no-cache add strace >/dev/null 2>&1; strace -V | head -1")).trim());
  for (const f of EXAMPLES.find((e) => e.id === "bug").files) await exec('cat > "$1"', [f.name], f.text);      // main.c, week.c, week.h
  await exec("cat > /tmp/shim.c", [], "#include <stdio.h>\n__attribute__((constructor)) static void f(void) { setvbuf(stdout, 0, _IONBF, 0); }\n");
  await exec("cat > /tmp/warm.c", [], "int main(void) { return 0; }\n");

  // what the engine does before and at the first Build (src/engine-gcc.js), and the small tools it calls
  await exec(`strace -f -o /tmp/gcc.trace -e trace=openat,execve sh -c '
    gcc -c -O1 /tmp/shim.c -o /tmp/shim.o &&
    gcc /tmp/warm.c /tmp/shim.o -o /tmp/warm -lm &&
    gcc -g -O0 -fdiagnostics-color=never -Wall -std=gnu17 -fpermissive -fsigned-char -o /tmp/prog main.c week.c /tmp/shim.o -lm &&
    /tmp/prog > /dev/null && cat /dev/null && sleep 0 && mkdir -p /tmp/x && rm -rf /tmp/x'`);
  const gccAll = await files("/tmp/gcc.trace");

  // a debug session as the engine drives it: breakpoints, run, stack, variables with their parts, step, finish, watch.
  // The commands go in with pauses, as clicks would: gdb takes the next one after the program has stopped.
  // No -f here: a program that strace follows cannot be traced by gdb as well (what it opens, the Build trace has).
  const steps = [
    ["-gdb-set mi-async on", "-gdb-set confirm off", "-gdb-set startup-with-shell off", "-environment-cd /work", "-break-insert -f week.c:5", "-break-insert -f week.c:42", "-exec-run"],
    ["-stack-list-frames --thread 1", "-stack-list-arguments --thread 1 --simple-values", "-stack-list-variables --thread 1 --frame 0 --simple-values", "-stack-list-variables --thread 1 --frame 1 --simple-values",
      '-var-create --thread 1 --frame 1 - * "temps"', '-var-list-children --all-values "var1" 0 100', '-data-evaluate-expression --thread 1 --frame 0 "n * 2"', "-exec-step --thread 1"],
    ["-exec-finish --thread 1"],
    ["-exec-next --thread 1"],
    ["-break-delete 1", "-exec-continue --thread 1"],
    ['-var-create --thread 1 --frame 0 - * "t"', '-var-list-children --all-values "var2" 0 100', "-exec-continue --thread 1"],
    ["-gdb-exit"],
  ].map((s) => s.join("\n") + "\n");
  const feed = steps.map((_, i) => `printf '%s' "$${i + 1}"; sleep 2`).join("; ");
  const mi = await exec(`( ${feed} ) | strace -o /tmp/gdb.trace -e trace=openat,execve gdb -q -nx --interpreter=mi3 /tmp/prog`, steps);
  if (!/reason="breakpoint-hit"[\s\S]*reason="function-finished"[\s\S]*reason="exited-normally"/.test(mi)) throw new Error("the traced gdb session did not run as planned:\n" + mi.slice(-1500));
  const gdbAll = await files("/tmp/gdb.trace");

  const seen = new Set(read("image/hot-boot.txt").split("\n").filter((l) => l && !l.startsWith("#")));
  const gcc = gccAll.filter((p) => !seen.has(p) && seen.add(p));
  const gdb = gdbAll.filter((p) => !seen.has(p) && seen.add(p));
  const head = (what) => `# ${what}\n# Recorded by image/trace.mjs (strace of the engine's own commands); do not edit by hand.\n`;
  writeFileSync(root + "image/hot-gcc.txt", head("What the first Build reads from the image, in that order, after the boot files (image/hot-boot.txt).") + gcc.join("\n") + "\n");
  writeFileSync(root + "image/hot-gdb.txt", head("What the first Debug reads from the image on top of that, in that order.") + gdb.join("\n") + "\n");
  console.log(`hot-gcc.txt ${gcc.length} files, hot-gdb.txt ${gdb.length} files`);
  console.log(gcc.slice(0, 10).join("\n") + "\n...\n" + gdb.slice(0, 8).join("\n"));
} finally {
  vm.write("poweroff\n");
  await Promise.race([vm.exited, new Promise((r) => setTimeout(r, 8000))]);
}
process.exit(0);
