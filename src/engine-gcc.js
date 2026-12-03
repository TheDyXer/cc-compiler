// The real thing: gcc builds the program and gdb steps it, inside the unkernel guest.
// Nothing here touches the page, so the same file runs under Node for the tests.
//
// Engine contract (the lite engine has the same one):
//   build(files) -> { ok, diags: [{ file, line, col, sev, msg }], log, cancelled }      cancel() ends a build early
//   start(mode, bps)   mode: "run" | "continue" (debug to the first breakpoint) | "step" (debug, stop at main)
//   resume(mode)       "continue" | "next" | "step" | "out"
//   pause(), stop(), input(text), eof(), setBreakpoints(bps)
//   stack() -> [{ fn, args, file, line }], then { more: true } when there are more calls than gdb lists      vars(i) -> { args, locals }      watch(text, i) -> node
//   heap() -> { events, cut, lost, stack, rss } | null    what a program built with tracking got from malloc and gave back
//   look() -> snapshot | null        every pointer in scope and the variables and blocks around them (gdb-look.js)
//   place(text, i) -> address      memory(addr, n) -> bytes, null where there is nothing      poke(addr, bytes)      maps() -> [{ from, to, perm, name }]
//   check(files, name, text, flags, pre) -> { out, err } | null        gcc's messages about a text that is not built (complete.js)
//   unset(files, flags) -> diags | null        what gcc thinks may be used before it is set
//   on.output(text), on.state({ state: "running" | "paused" | "exited" | "error", ... })
import { parseMi, miQuote } from "./mi.js";
import { LOOK_PY_SOURCE } from "./gdb-look.js";

export const PROJECT = "/home/user/project";
const BIN = "/tmp/prog";
// The defaults make gcc 15 here accept what the gcc of a school PC (Code::Blocks, gcc 13 or older) accepts:
//   -std=gnu17      gcc 15 would use C23, where `int f();` means "no arguments" and old code stops compiling
//   -fpermissive    `main()` without a type, a call without a declaration: warnings, as they were before gcc 14
//   -fsigned-char   plain char is unsigned on arm64 and signed on a PC; `char c = getchar(); c != EOF` would never end
export const DEFAULT_FLAGS = "-Wall -std=gnu17 -fpermissive -fsigned-char";
const END_BUILD = 'for d in /proc/[0-9]*; do [ "$(readlink $d/cwd 2>/dev/null)" = "$0" ] && case "$(cat $d/comm 2>/dev/null)" in gcc|g++|cc1|cc1plus|collect2|as|ld) kill -9 ${d#/proc/};; esac; done; true';
export const DEFAULT_CPP_FLAGS = "-Wall -std=gnu++17 -fsigned-char";
// for check(): every message, errors only, in gcc's plain form, at the place where a macro is used
const CHECK = "/tmp/.cc-check", CHECK_FLAGS = ["-w", "-Wno-fatal-errors", "-fmax-errors=0", "-fdiagnostics-plain-output", "-ftrack-macro-expansion=0"];
const FIXED_FLAGS = ["-g", "-O0", "-fdiagnostics-color=never"];
const SIGNALS = { 2: "SIGINT", 4: "SIGILL", 6: "SIGABRT", 7: "SIGBUS", 8: "SIGFPE", 9: "SIGKILL", 11: "SIGSEGV", 13: "SIGPIPE", 15: "SIGTERM" };
const MEANING = { SIGINT: "Interrupt", SIGILL: "Illegal instruction", SIGABRT: "Aborted", SIGBUS: "Bus error", SIGFPE: "Arithmetic exception", SIGKILL: "Killed", SIGSEGV: "Segmentation fault", SIGPIPE: "Broken pipe", SIGTERM: "Terminated" };
const MAX_KIDS = 100, MAX_DEPTH = 3;
const EFFECT = /[\w)\]]\s*\(|\+\+|--|(<<|>>|[^=!<>])=(?!=)/;      // a call, ++, -- or an assignment in a watch: working it out again would do it again
// gdb writes this into the program's terminal: the terminal already belongs to the process that holds it open
const TTY_NOISE = /^&"warning: GDB: Failed to set controlling terminal: [^\r\n]*\r?\n/;
// Linked into every program. Alpine's C library keeps a line without its newline in a buffer, so the prompt of
// printf("Number: "); scanf(...) would show only after the answer. A Windows console shows it at once; so do we.
const SHIM = "/tmp/.cc-stdout.o";
const SHIM_SOURCE = "#include <stdio.h>\n__attribute__((constructor)) static void cc_stdout_unbuffered(void) { setvbuf(stdout, 0, _IONBF, 0); }\n";
// The heap tracker, linked in only when build() is asked for it: each block the program gets or gives back, in order,
// into a file mapping that outlives a crash and can be read while the program is paused (heap() below; src/heap.js says
// what it means). Op 1: a block of `size` bytes at `addr`; op 2: `addr` given back; pc: where in the program the call returns to.
const HEAP = "/tmp/.cc-heap.o", HEAP_LOG = "/tmp/.cc-heap", CAP = 200000;
const LOOK_MAX = 60;                 // blocks whose insides look() reads
const LIVE_MAX = 2000;               // above this many blocks in use a stop does not look for the ones no pointer reaches
// the calls gdb lists at a stop, newest first: each costs about 2 ms of every stop, and endless recursion is 130,000 deep
const STACK_MAX = 200;
const WRAP = "/tmp/.cc-wrap";        // the linker options that send these calls through the tracker, as a response file
const WRAPPED = ["malloc", "calloc", "realloc", "free", "strdup", "strndup", "aligned_alloc", "reallocarray", "getline", "asprintf"];
const HEAP_SOURCE = `#define _GNU_SOURCE
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <stdarg.h>
#include <stdint.h>
#include <dlfcn.h>
#include <elf.h>
#include <fcntl.h>
#include <pthread.h>
#include <unistd.h>
#include <sys/mman.h>
#include <sys/resource.h>
struct cc_ev { uint64_t op, addr, size, pc; };
struct cc_log { uint64_t n, base, rss, cap; struct cc_ev e[${CAP}]; };
struct cc_log *__cc_heap;
extern char __executable_start;
static void cc_child(void) { __cc_heap = 0; }      /* a child process is not this program: its free() is of its own copy */
__attribute__((constructor(101))) static void cc_start(void) {
  int fd = open("${HEAP_LOG}", O_RDWR | O_CREAT | O_TRUNC, 0600);
  if (fd < 0) return;
  if (!ftruncate(fd, sizeof *__cc_heap)) {
    void *m = mmap(0, sizeof *__cc_heap, PROT_READ | PROT_WRITE, MAP_SHARED, fd, 0);
    if (m != MAP_FAILED) {
      __cc_heap = m; __cc_heap->cap = ${CAP};
      __cc_heap->base = ((Elf64_Ehdr *)&__executable_start)->e_type == ET_DYN ? (uint64_t)&__executable_start : 0;
      pthread_atfork(0, 0, cc_child);
    }
  }
  close(fd);
}
__attribute__((destructor)) static void cc_end(void) { struct rusage u; if (__cc_heap && !getrusage(RUSAGE_SELF, &u)) __cc_heap->rss = u.ru_maxrss; }
void __cc_put(int op, void *a, size_t s, void *pc) {
  if (!__cc_heap) return;
  uint64_t i = __atomic_fetch_add(&__cc_heap->n, 1, __ATOMIC_RELAXED);
  if (i < ${CAP}) __cc_heap->e[i] = (struct cc_ev){ op, (uint64_t)a, s, (uint64_t)pc };
}
#define PC __builtin_return_address(0)
void *__real_malloc(size_t); void *__real_calloc(size_t, size_t); void *__real_realloc(void *, size_t); void __real_free(void *);
char *__real_strdup(const char *); char *__real_strndup(const char *, size_t); void *__real_aligned_alloc(size_t, size_t);
void *__real_reallocarray(void *, size_t, size_t); ssize_t __real_getline(char **, size_t *, FILE *);
void *__wrap_malloc(size_t n) { void *p = __real_malloc(n); if (p) __cc_put(1, p, n, PC); return p; }
void *__wrap_calloc(size_t a, size_t b) { void *p = __real_calloc(a, b); if (p) __cc_put(1, p, a * b, PC); return p; }
void *__wrap_realloc(void *q, size_t n) { void *p = __real_realloc(q, n); if (p) { if (q) __cc_put(2, q, 0, PC); __cc_put(1, p, n, PC); } return p; }
void __wrap_free(void *p) { if (p) __cc_put(2, p, 0, PC); __real_free(p); }
char *__wrap_strdup(const char *s) { char *p = __real_strdup(s); if (p) __cc_put(1, p, strlen(p) + 1, PC); return p; }
char *__wrap_strndup(const char *s, size_t n) { char *p = __real_strndup(s, n); if (p) __cc_put(1, p, strlen(p) + 1, PC); return p; }
void *__wrap_aligned_alloc(size_t a, size_t n) { void *p = __real_aligned_alloc(a, n); if (p) __cc_put(1, p, n, PC); return p; }
void *__wrap_reallocarray(void *q, size_t a, size_t b) { void *p = __real_reallocarray(q, a, b); if (p) { if (q) __cc_put(2, q, 0, PC); __cc_put(1, p, a * b, PC); } return p; }
/* a program may have a getline of its own (K&R's, with other arguments): then they go to it untouched. RTLD_NEXT,
   because RTLD_DEFAULT finds that one: the linker exports what a library has too */
ssize_t __wrap_getline(char **s, size_t *n, FILE *f) {
  static int own = -1;
  if (own < 0) own = (void *)__real_getline != dlsym(RTLD_NEXT, "getline");
  if (own) return __real_getline(s, n, f);
  char *q = *s; size_t m = *n;
  ssize_t r = __real_getline(s, n, f);
  if (*s != q || *n != m) { if (q) __cc_put(2, q, 0, PC); if (*s) __cc_put(1, *s, *n, PC); }
  return r;
}
int __wrap_asprintf(char **s, const char *fmt, ...) {
  va_list ap; va_start(ap, fmt); int r = vasprintf(s, fmt, ap); va_end(ap);
  if (r >= 0) __cc_put(1, *s, r + 1, PC);
  return r;
}
`;
// For a C++ program: new and delete, weak so a program's own win. They are the ones libstdc++.so calls too: a string it
// makes and a string it takes away are both in the log. They go on to the library's own (the next ones after the
// program), all forms to the plain one, as the library's do. Where the program has its own plain form, the others go
// to the library's, which call that.
const HEAP_CPP = "/tmp/.cc-heap-cpp.o";
const HEAP_CPP_SOURCE = `#define _GNU_SOURCE
#include <stddef.h>
#include <dlfcn.h>
#define PC __builtin_return_address(0)
#define WEAK __attribute__((weak))
#define NEXT(type, args, name) ({ static type (*f) args; if (!f) f = (type (*) args)dlsym(RTLD_NEXT, name); f; })
void __cc_put(int op, void *a, size_t s, void *pc);
static void *log_new(void *p, size_t n, void *pc) { if (p) __cc_put(1, p, n, pc); return p; }
static void log_del(void *p, void *pc) { if (p) __cc_put(2, p, 0, pc); }
void *__cc_new(size_t n) { return log_new(NEXT(void *, (size_t), "_Znwm")(n), n, PC); }
void __cc_del(void *p) { log_del(p, PC); NEXT(void, (void *), "_ZdlPv")(p); }
void *_Znwm(size_t n) __attribute__((weak, alias("__cc_new")));
void _ZdlPv(void *p) __attribute__((weak, alias("__cc_del")));
WEAK void *_Znam(size_t n) { return _Znwm == __cc_new ? log_new(NEXT(void *, (size_t), "_Znwm")(n), n, PC) : NEXT(void *, (size_t), "_Znam")(n); }
WEAK void *_ZnwmRKSt9nothrow_t(size_t n, const void *t) { return _Znwm == __cc_new ? log_new(NEXT(void *, (size_t), "malloc")(n ? n : 1), n, PC) : NEXT(void *, (size_t, const void *), "_ZnwmRKSt9nothrow_t")(n, t); }
WEAK void *_ZnamRKSt9nothrow_t(size_t n, const void *t) { return _Znwm == __cc_new ? log_new(NEXT(void *, (size_t), "malloc")(n ? n : 1), n, PC) : NEXT(void *, (size_t, const void *), "_ZnamRKSt9nothrow_t")(n, t); }
#define DEL(name, args, call) WEAK void name args { if (_ZdlPv == __cc_del) { log_del(p, PC); NEXT(void, (void *), "_ZdlPv")(p); } else NEXT(void, args, #name) call; }
DEL(_ZdaPv, (void *p), (p))
DEL(_ZdlPvm, (void *p, size_t n), (p, n))
DEL(_ZdaPvm, (void *p, size_t n), (p, n))
`;
// The C++ part of gcc is on a disk of its own (image/cpp.mjs), /dev/wdb; here it gets to its places. As root, once per boot
const CPP_SETUP = `mkdir -p /opt/cpp && mount -t erofs -o ro /dev/wdb /opt/cpp && cd /opt/cpp && mkdir -p /usr/include/c++ && mount --bind usr/include/c++ /usr/include/c++ &&
cp /opt/cpp/usr/bin/g++ /usr/bin/g++ && for f in usr/libexec/gcc/*/*/cc1plus usr/lib/*.a; do [ -e "/$f" ] || ln -s "/opt/cpp/$f" "/$f"; done && ln -sf libstdc++.so.6 /usr/lib/libstdc++.so`;
// for gdb in a C++ program: the library's values as people know them (a vector as its elements), and Step into stays out of its headers
const CPP_GDB = ['python import sys; sys.path.insert(0, "/usr/share/gcc-" + __import__("os").listdir("/usr/lib/gcc/aarch64-alpine-linux-musl")[0] + "/python")',
  "python from libstdcxx.v6 import register_libstdcxx_printers; register_libstdcxx_printers(None)",
  ...["/usr/include/c++/*/*", "/usr/include/c++/*/*/*", "/usr/include/c++/*/*/*/*"].map((g) => `skip -gfi ${g}`)];
const PCH = "/tmp/.cc-pch", PCH_KEEP = 3;      // the programs' headers, compiled once; each is 30 to 140 MB of the guest's memory
// The ones the disk brings ready-made, for the default options
export const READY = ["iostream", "string"], READY_DIR = "usr/share/cc-pch";
// gcc's options for one file: ours, then the user's; a -std for the other language is left out, as it means nothing there
export const optionsFor = (name, flags) => [...FIXED_FLAGS, ...flags.split(/\s+/).filter((f) => f && !(isCpp(name) ? /^-std=(c|gnu|iso9899:)\d/ : /^-std=(c|gnu)\+\+/).test(f))];
const isC = (n) => /\.c$/i.test(n), isCpp = (n) => /\.(cpp|cc|cxx|c\+\+)$/i.test(n);
/** The #include <...> lines a program begins with (only comments before and between them), as they are. A project's own
 *  header is looked into the same way, its include guard skipped; what comes after it stays out: it may depend on it. */
export function leadingIncludes(text, files = [], depth = 0) {
  const gap = "(?:\\s|\\/\\/[^\\n]*(?:\\n|$)|\\/\\*(?:[^*]|\\*(?!\\/))*\\*\\/)*", one = new RegExp(`^${gap}#[ \\t]*include[ \\t]*(<[^>\\n]+>|"[^"\\n]+")[ \\t]*(?=\\r?\\n|\\/\\/|\\/\\*|$)`), out = [];
  if (depth) text = text.replace(new RegExp(`^${gap}#[ \\t]*(?:pragma[ \\t]+once\\b|ifndef[ \\t]+(\\w+)[^\\n]*\\n${gap}#[ \\t]*define[ \\t]+\\1[ \\t]*(?=\\r?\\n))`), "");
  for (let m; (m = one.exec(text)); text = text.slice(m[0].length)) {
    if (m[1][0] === "<") { out.push(`#include ${m[1]}`); continue; }
    const own = files.find((f) => f.name === m[1].slice(1, -1));
    if (own && depth < 4) out.push(...leadingIncludes(own.text, files, depth + 1));
    break;
  }
  return out;
}
// whether a file's object depends on nothing but the project's texts: every quoted include is one of the headers, no clock
const pure = (files) => files.every((f) => !/__(DATE|TIME|TIMESTAMP)__|#\s*embed\b/.test(f.text) && [...f.text.matchAll(/^[ \t]*#[ \t]*include[ \t]*"([^"\n]+)"/gm)].every((m) => !isC(m[1]) && !isCpp(m[1]) && files.some((g) => g.name === m[1])));
// The log in one read after the program ended: the header (count, load address, process peak) and the events
const READ_LOG = `n=$(od -A n -t u8 -N 8 "$0" | tr -d " "); [ "$n" -gt ${CAP} ] && n=${CAP}; head -c $((32 + 32 * n)) "$0"`;
// gdb's side while the program is paused: -cc-heap FROM MAX gives the events from FROM on as "op addr size file line"
// (the line comes from the call's address), which live blocks no pointer reaches (not above MAX blocks, nor with several
// threads, whose stacks would have to be searched too, nor when main is further out than gdb lists), and how many bytes
// of stack are in use. The roots are only the variables in scope in each frame up to main, the registers an unfinished
// expression keeps its values in, and the program's own .data and .bss: the whole stack or the whole writable page gave
// wrong answers (docs/plans).
// No imports: each module is a file the visitor would have to download.
const HEAP_PY = "/tmp/.cc-heap.py", LOOK_PY = "/tmp/.cc-look.py";
const HEAP_PY_SOURCE = `import gdb
class Heap(gdb.MICommand):
    def __init__(self):
        super().__init__("-cc-heap")
        self.log = None
        self.live = {}
        self.done = 0
        self.data = None
        self.top = None
    def invoke(self, argv):
        inf = gdb.selected_inferior()
        if self.log is None:
            self.log = int(gdb.parse_and_eval("(unsigned long)__cc_heap"))
        if not self.log:
            return {"n": "0", "ev": []}
        n = inf.read_memory(self.log, 8).cast("Q")[0]
        upto, first, out, where = min(n, ${CAP}), int(argv[0]), [], {}
        if upto > first:
            ev = inf.read_memory(self.log + 32 + 32 * first, 32 * (upto - first)).cast("Q")
            for i in range(0, len(ev), 4):
                op, a, s, pc = ev[i], ev[i + 1], ev[i + 2], ev[i + 3]
                if pc not in where:
                    sal = gdb.find_pc_line(pc - 4)
                    where[pc] = "%s %d" % (sal.symtab.filename if sal.symtab else "-", sal.line)
                out.append("%d %x %d %s" % (op, a, s, where[pc]))
                if first + i // 4 >= self.done:
                    if op == 1:
                        self.live.setdefault(a, s)
                    else:
                        self.live.pop(a, None)
            self.done = max(self.done, upto)
        frames, f = [], gdb.newest_frame()
        while f is not None:
            frames.append(f)
            if f.name() == "main":
                break
            f = f.older()
        r = {"n": str(n), "ev": out}
        if frames[-1].name() != "main":
            return r
        if self.top is None:
            # where main's frame begins (gdb does not go past main); main runs once, so it holds for the whole run
            was = gdb.selected_frame()
            frames[-1].select()
            self.top = int(gdb.execute("info frame", False, True).split("frame at ")[1].split(":")[0], 16)
            was.select()
        r["stack"] = str(self.top - int(frames[0].read_register("sp")))
        if len(self.live) <= int(argv[1]) and len(inf.threads()) == 1:
            r["lost"] = self.scan(inf, frames) if self.live else []
        return r
    def scan(self, inf, frames):
        live, starts = self.live, sorted(self.live)
        low, high = starts[0], starts[-1] + max(live.values()) + 1
        tops = {t.to_bytes(5, "little") for b in starts for t in range(b >> 24, (b + live[b] >> 24) + 1)}
        seen, todo = set(), []
        def find(w):
            lo, hi = 0, len(starts)
            while lo < hi:
                mid = (lo + hi) // 2
                if starts[mid] <= w:
                    lo = mid + 1
                else:
                    hi = mid
            return lo - 1
        def mark(w):
            if low <= w < high:
                b = w if w in live else starts[find(w)]
                if b not in seen and w < b + max(live[b], 1):
                    seen.add(b)
                    todo.append(b)
        def words(lo, hi):
            # addresses of the blocks share their upper five bytes: searching for those is far quicker than a look at each word
            lo = (lo + 7) & ~7
            while hi - lo >= 8:
                n = min((hi - lo) & ~7, 1048576)
                try:
                    m = bytes(inf.read_memory(lo, n))
                except gdb.MemoryError:
                    return
                lo += n
                for t in tops:
                    p = m.find(t)
                    while p >= 0:
                        if p & 7 == 3:
                            mark(int.from_bytes(m[p - 3:p + 5], "little"))
                        p = m.find(t, p + 1)
        for f in frames[1:]:
            for k in range(19, 29):
                try:
                    mark(int(f.read_register("x%d" % k)))
                except (gdb.error, ValueError):
                    pass
        for f in frames:
            try:
                bl = f.block()
            except RuntimeError:
                continue
            while bl is not None and not (bl.is_global or bl.is_static):
                for s in bl:
                    if s.is_variable or s.is_argument:
                        try:
                            v = s.value(f)
                            if v.address is not None:
                                words(int(v.address), int(v.address) + s.type.sizeof)
                        except (gdb.error, gdb.MemoryError):
                            pass
                bl = bl.superblock
        if self.data is None:
            self.data = []
            for l in gdb.execute("info files", False, True).splitlines():
                w = l.split()
                if len(w) == 5 and w[4] in (".data", ".bss"):
                    self.data.append((int(w[0], 16), int(w[2], 16)))
        for lo, hi in self.data:
            words(lo, hi)
        while todo:
            b = todo.pop()
            words(b, b + live[b])
        return ["%x" % b for b in starts if b not in seen]
heap = Heap()
`;

const short = (path) => (path.startsWith(PROJECT + "/") ? path.slice(PROJECT.length + 1) : path);

/** gcc's and ld's messages -> the list under "Build messages". */
export function parseDiagnostics(text, failed) {
  const diags = [];
  let from = null;      // C++: the project's line that made gcc look into a library header
  for (const line of text.split("\n")) {
    if (/^\S+: (In|At) /.test(line)) from = null;
    // main.cpp:10:14:   required from here
    let m = /^([^\s:/][^:]*):(\d+):(\d+):\s+required from /.exec(line);
    if (m) { from = { file: m[1], line: +m[2], col: +m[3] }; continue; }
    // main.c:5:12: error: expected ';' before 'return'
    m = /^([^\s:][^:]*):(\d+):(?:(\d+):)? (fatal error|error|warning|note): (.*)$/.exec(line);
    if (m) {
      const at = m[1].startsWith("/usr/") && m[4] !== "note" && from ? from : { file: short(m[1]), line: +m[2], col: +m[3] || 0 };
      diags.push({ ...at, sev: m[4] === "fatal error" ? "error" : m[4], msg: m[5] });
      continue;
    }
    // .../ld: /home/user/project/main.c:5:(.text+0x18): undefined reference to `foo'   (ld knows the line thanks to -g)
    m = /^(?:\S*\bld: )?([^\s:][^:]*):(\d+):\([^)]*\): (.*)$/.exec(line);
    if (m) { diags.push({ file: short(m[1]), line: +m[2], col: 0, sev: "error", msg: m[3] }); continue; }
    m = /^(?:\S*\bld: )?[^\s:][^:]*\.o:\([^)]*\): (.*)$/.exec(line) || /^(?:\S*\bld|collect2|gcc|cc1|g\+\+|cc1plus): (?:fatal error: |error: )?(.*)$/.exec(line);
    if (m && !/ld returned \d+ exit status|in function /.test(m[1])) diags.push({ file: "", line: 0, col: 0, sev: "error", msg: m[1] });
  }
  if (failed && !diags.some((d) => d.sev === "error")) diags.push({ file: "", line: 0, col: 0, sev: "error", msg: text.trim().split("\n").pop() || "the compiler failed without a message" });
  return diags;
}

export async function* textLines(stream) {
  const reader = stream.getReader(), dec = new TextDecoder();
  let rest = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    const parts = (rest + dec.decode(value, { stream: true })).split("\n");
    rest = parts.pop();
    yield* parts;
  }
  if (rest) yield rest;
}

/** gdb's machine interface: commands go out with a number, the answer with that number settles the promise. */
class Mi {
  #next = 1;
  #waiting = new Map();
  constructor(proc, onRecord) {
    this.out = proc.stdin.getWriter();
    proc.stderr.cancel().catch(() => {});
    this.closed = (async () => {
      for await (const line of textLines(proc.stdout)) {
        let r;
        try { r = parseMi(line); } catch { continue; }      // a line we cannot read is not worth a dead session
        const w = r.type === "result" ? this.#waiting.get(r.token) : null;
        if (w) { this.#waiting.delete(r.token); r.cls === "error" ? w.bad(new Error(r.data.msg || "gdb error")) : w.ok(r.data); }
        else onRecord(r);
      }
      for (const w of this.#waiting.values()) w.bad(new Error("the debugger ended"));
      this.#waiting.clear();
    })().catch(() => {});
  }
  send(cmd) {
    const token = this.#next++;
    return new Promise((ok, bad) => {
      this.#waiting.set(token, { ok, bad });
      this.out.write(`${token}${cmd}\n`).catch(bad);
    });
  }
}

export class GccEngine {
  name = "gcc";
  state = "idle";
  cpus = 1;             // CPU cores the guest has: with more than one, files are compiled side by side
  #synced = new Map();  // file name -> the text the guest has
  #syncing = Promise.resolve();
  #abort = null;        // ends the build under way
  #ending = null;       // until what the last cancelled one had started is gone
  #idle = null;         // the gdb of the last session, waiting for the next one
  #parking = Promise.resolve();      // until that gdb has let go of its program
  #checked = null;      // the same for check()
  #bps = [];            // what the page wants
  #ids = new Map();     // "file:line" -> gdb's breakpoint number
  #frames = [];
  #cut = false;         // there are more calls than #frames: main and the first ones are further out
  #thread = "1";
  #finishing = "";      // the function a "step out" is leaving
  #interrupting = null; // settles when the stop we asked for arrives
  #queue = Promise.resolve();
  #starting = null;     // the start that is under way
  #run = 0;             // counts sessions, so an old one that ends late changes nothing
  #tracker = null;      // the heap tracker's files: made when they are first asked for
  #tracked = false;     // the program has the tracker in it
  #lookFile = null;     // gdb-look.js, put into the guest when it is first asked for
  #looker = null;       // it is loaded into this session's gdb
  #heapEv = [];         // the tracker's events of this session, as far as they were read
  #final = Promise.resolve(null);      // the whole log, read once after the program ended; null: not read yet

  #objs = new Map();    // C++: file name -> { key, r }: what its object was made of, and what gcc said
  #pch = new Map();     // C++: the precompiled headers made here, oldest first: options and includes -> { opts, set, path, done }
  #made = 0;
  idle = Promise.resolve();      // C++: until the one under way is made

  /** vm: an unkernel kernel handle. on: { output(text), state(s) }. cpp: the C++ disk is attached. */
  constructor(vm, on = {}, { cpp = false } = {}) {
    this.vm = vm; this.on = on; this.cpp = cpp;
    // Compiled once per boot, and at once: this also loads gcc and the linker from the image before the first Build.
    // Nothing here starts gdb: the debugger's files are fetched when it is first used (image/hot-gdb.txt).
    this.ready = (async () => {
      const cc = await vm.exec("gcc", ["-c", "-O1", "-x", "c", "-", "-o", SHIM], { input: SHIM_SOURCE });
      const ld = cc.exitCode ? cc : await vm.exec("gcc", ["-x", "c", "-", "-x", "none", SHIM, "-o", "/tmp/.cc-warm", "-lm"], { input: "int main(void) { return 0; }\n" });
      if (ld.exitCode) throw new Error(`gcc does not work in this guest: ${(cc.stderr + ld.stderr).trim().slice(0, 400)}`);
      if (!cpp) return;
      const on = await vm.exec("sh", ["-c", CPP_SETUP], { user: "root" });
      if (on.exitCode) throw new Error(`C++ could not be set up: ${on.stderr.trim().slice(0, 400)}`);
    })();
    this.ready.catch(() => {});
  }

  #emit(s) { this.state = s.state; this.on.state?.(s); }

  // ---------- build ----------
  async #makeTracker() {
    const put = (path, text) => this.#put(path, text);
    const [cc] = await Promise.all([this.vm.exec("gcc", ["-c", "-O1", "-x", "c", "-", "-o", HEAP], { input: HEAP_SOURCE }),
      put(WRAP, "-Wl," + WRAPPED.map((f) => "--wrap=" + f).join(",") + "\n"), put(HEAP_PY, HEAP_PY_SOURCE)]);
    const cxx = this.cpp && !cc.exitCode ? await this.vm.exec("gcc", ["-c", "-O1", "-fexceptions", "-fno-builtin", "-w", "-x", "c", "-", "-o", HEAP_CPP], { input: HEAP_CPP_SOURCE }) : cc;
    if (cxx.exitCode) { this.#tracker = null; throw new Error(`the memory tracker could not be built: ${cxx.stderr.trim().slice(0, 400)}`); }
  }

  /** flags: the user's own gcc options as one line (default DEFAULT_FLAGS); they come after ours, so -O2 or -std=c23 win.
   *  track: put the heap tracker into the program, for heap(). */
  async build(files, flags = DEFAULT_FLAGS, track = false) {
    const { signal } = this.#abort = new AbortController();
    const cancelled = new Promise((_, bad) => signal.addEventListener("abort", () => bad(signal.reason)));
    cancelled.catch(() => {});
    try { return await Promise.race([this.#build(files, flags, track, signal), cancelled]); }
    catch (e) { if (signal.aborted) return { ok: false, cancelled: true, diags: [], log: "" }; throw e; }
    finally { if (this.#abort?.signal === signal) this.#abort = null; }
  }
  // Aborting the exec ends gcc's driver, not what it started: that is ended by name, as far as it works in the project's folder
  cancel() {
    if (!this.#abort) return;
    this.#abort.abort();
    this.#ending = this.vm.exec("sh", ["-c", END_BUILD, PROJECT]).catch(() => {});
  }

  async #build(files, flags, track, signal) {
    await Promise.all([this.#ending, this.#sync(files), this.ready, this.#final, track && (this.#tracker ??= this.#makeTracker())]);      // #final: the last log is read before a new program replaces it
    signal.throwIfAborted();
    this.#final = Promise.resolve(null);
    this.#tracked = track;
    const sources = files.map((f) => f.name).filter((n) => isC(n) || isCpp(n)), cxx = sources.some(isCpp);
    const no = (msg) => ({ ok: false, log: "", diags: [{ file: "", line: 0, col: 0, sev: "error", msg }] });
    if (!sources.length) return no(`There is no ${this.cpp ? ".cpp or .c" : ".c"} file to compile`);
    if (cxx && !this.cpp) return no("C++ has a page of its own: choose C++ in Options");
    // gcc gets the options as separate arguments, never through a shell
    const run = async (tool, args) => { const r = await this.vm.exec(tool, args, { cwd: PROJECT, signal }); return { failed: r.exitCode !== 0, err: r.stderr, log: `$ ${tool} ${args.join(" ")}\n${r.stderr}${r.stdout}` }; };
    const after = [SHIM, ...(track ? [HEAP, ...(cxx ? [HEAP_CPP] : []), "@" + WRAP] : []), "-lm"];
    let done;
    if (cxx || (this.cpus > 1 && sources.length > 1)) {
      const objs = sources.map((name) => `/tmp/.cc-${name}.o`), keep = cxx && pure(files);
      const one = async (name, i) => {
        if (!isCpp(name)) return run("gcc", [...optionsFor(name, flags), "-c", "-o", objs[i], name]);
        const { text } = files.find((f) => f.name === name);
        const key = JSON.stringify([optionsFor(name, flags), text, files.filter((f) => !isC(f.name) && !isCpp(f.name)).map((f) => [f.name, f.text])]), was = this.#objs.get(name);
        if (keep && was?.key === key) return { ...was.r, log: `# ${name} (as before)\n${was.r.err}` };
        this.#objs.delete(name);
        const lines = [...new Set(leadingIncludes(text, files))].sort();
        const r = await run("g++", [...optionsFor(name, flags), ...this.#header(lines, flags).use, "-c", "-o", objs[i], name]);
        if (!r.failed) { this.#objs.set(name, { key, r }); this.#warm(lines, flags); }
        return r;
      };
      if (this.cpus > 1) done = await Promise.all(sources.map(one));
      else { done = []; for (const [i, name] of sources.entries()) { signal.throwIfAborted(); done.push(await one(name, i)); } }
      signal.throwIfAborted();
      if (!done.some((r) => r.failed)) done.push(await run(cxx ? "g++" : "gcc", [...optionsFor(cxx ? "x.cpp" : "x.c", flags), "-o", BIN, ...objs, ...after]));
    } else done = [await run("gcc", [...optionsFor("x.c", flags), "-o", BIN, ...sources, ...after])];
    const failed = done.some((r) => r.failed);
    return { ok: !failed, diags: parseDiagnostics(done.map((r) => r.err).join(""), failed), log: done.map((r) => r.log).join("") };
  }

  /** What gcc says about `text` in place of the file `name`: { out, err }. Nothing is built, and the project folder is left
   *  alone (a Build may be writing it): the other files stand in a folder of their own. pre: only preprocess, show the macros. */
  async check(files, name, text, flags = DEFAULT_FLAGS, pre = false) {
    await this.ready;
    const others = new Map(files.filter((f) => f.name !== name).map((f) => [f.name, f.text])), was = this.#checked ?? new Map();
    const gone = [...was.keys()].filter((n) => !others.has(n)), changed = [...others].filter(([n, t]) => was.get(n) !== t);
    if (!this.#checked || gone.length) await this.vm.exec("sh", ["-c", 'mkdir -p "$0" && cd "$0" && rm -f -- "$@"', CHECK, ...gone]);
    await Promise.all(changed.map(([n, t]) => this.vm.exec("sh", ["-c", 'cat > "$0"', n], { cwd: CHECK, input: t })));
    this.#checked = others;
    const r = await this.vm.exec("gcc", [...flags.split(/\s+/).filter(Boolean), ...CHECK_FLAGS, pre ? "-E" : "-fsyntax-only", ...(pre ? ["-dD"] : []), "-x", "c", "-"], { cwd: CHECK, input: text, signal: AbortSignal.timeout(15000) });      // an #include of something endless must not stay
    return { out: r.stdout, err: r.stderr };
  }

  // The project folder in the guest holds exactly the editor's files (and whatever the program wrote next to them).
  // Written through the guest, not through a host mount: a mounted file can show its old text for up to a second.
  // C++: reading <iostream> and its kind takes seconds each time. So headers are kept compiled (gcc's precompiled
  // headers), and the largest kept set that is part of what a file begins with is put in front of it. Its own lines
  // then find those headers read already: the program means the same, the library's own headers do not care about order.
  #header(lines, flags) {
    const opts = optionsFor("x.cpp", flags).join("\n"), kept = [...this.#pch.values()];
    if (opts === optionsFor("x.cpp", DEFAULT_CPP_FLAGS).join("\n")) kept.push(...READY.map((h) => ({ opts, set: [`#include <${h}>`], path: `/opt/cpp/${READY_DIR}/${h}.h`, done: true })));
    const best = kept.filter((p) => p.done && p.opts === opts && p.set.every((l) => lines.includes(l))).sort((x, y) => y.set.length - x.set.length)[0];
    return { use: best ? ["-include", best.path] : [], exact: !lines.length || best?.set.length === lines.length };
  }
  // After a Build that had to read headers: all of them are compiled into one for the next time, while nothing else wants the CPU
  #warm(lines, flags) {
    if (this.#header(lines, flags).exact) return;
    const opts = optionsFor("x.cpp", flags), key = [...opts, ...lines].join("\n");
    if (this.#pch.has(key)) return;
    const p = { opts: opts.join("\n"), set: lines, path: `${PCH}/${++this.#made}.h`, done: false };
    this.#pch.set(key, p);
    this.idle = this.idle.then(async () => {
      const w = await this.vm.exec("sh", ["-c", `mkdir -p ${PCH} && cat > "$0" && [ "$(awk '/MemAvailable/ { print $2 }' /proc/meminfo)" -gt 300000 ]`, p.path], { input: lines.join("\n") + "\n" });
      if (!w.exitCode) p.done = !(await this.vm.exec("nice", ["-n", "19", "g++", ...opts, "-w", "-x", "c++-header", p.path, "-o", p.path + ".gch"])).exitCode;
      while (this.#pch.size > PCH_KEEP) {
        const [old, q] = this.#pch.entries().next().value;
        this.#pch.delete(old);
        await this.vm.exec("rm", ["-f", q.path, q.path + ".gch"]);
      }
    }).catch(() => {});
  }

  #sync(files) { return (this.#syncing = this.#syncing.catch(() => {}).then(() => this.#write(files))); }      // one after the other: a cancelled build may still be writing
  async #write(files) {
    const sh = (script, args, opts) => this.vm.exec("sh", ["-c", script, ...args], opts).then((r) => { if (r.exitCode) throw new Error(`could not write the files: ${r.stderr.trim()}`); });
    const gone = [...this.#synced.keys()].filter((n) => !files.some((f) => f.name === n));
    // names travel as arguments, never inside the script text
    if (!this.#synced.size || gone.length) await sh('mkdir -p "$0" && cd "$0" && rm -f -- "$@"', [PROJECT, ...gone]);
    for (const n of gone) this.#synced.delete(n);
    await Promise.all(files.filter((f) => this.#synced.get(f.name) !== f.text).map((f) => sh('cat > "$0"', [f.name], { cwd: PROJECT, input: f.text }).then(() => this.#synced.set(f.name, f.text))));
  }

  // ---------- run and debug ----------
  start(mode, bps = []) {
    // kept from the first moment, so a Pause pressed while gdb is still loading (its first use fetches it from
    // the image) waits for the start instead of finding nothing to pause
    const starting = this.#starting = (async () => {
      await this.stop();
      await this.#final;
      this.#heapEv = [];
      this.#looker = null;
      this.#final = null;            // heap() reads the file once this program has ended
      this.#bps = bps.map((b) => ({ file: b.file, line: b.line }));
      const run = ++this.#run;
      await (mode === "run" ? this.#startPlain(run) : this.#startDebug(run, mode));
    })();
    const done = () => { if (this.#starting === starting) this.#starting = null; };
    starting.then(done, done);
    return starting;
  }

  // copies what a terminal prints to the page, until the terminal closes
  async #pipe(stream, run, strip) {
    const reader = stream.getReader(), dec = new TextDecoder();
    let head = strip ? "" : null, breath = Date.now();
    for (;;) {
      const { done, value } = await reader.read().catch(() => ({ done: true }));
      if (done) break;
      // A program that prints without end would keep this loop busy forever. A pause every few milliseconds lets
      // the page draw and take clicks; the terminal fills meanwhile and the program waits, as on a real one.
      if (Date.now() - breath > 8) { await new Promise((r) => setTimeout(r, 0)); breath = Date.now(); }
      let text = dec.decode(value, { stream: true });
      if (head !== null) {            // hold back the start until gdb's own line can be told apart
        head += text;
        if (head.length < 120 && !head.includes("\n")) continue;
        text = head.replace(strip, "");
        head = null;
      }
      if (run === this.#run && text) this.on.output?.(text);
    }
    if (head && run === this.#run) this.on.output?.(head.replace(strip, ""));
  }

  async #startPlain(run) {
    const proc = this.proc = await this.vm.spawn(BIN, [], { cwd: PROJECT });
    this.#emit({ state: "running" });
    this.#queue = (async () => {
      await this.#pipe(proc.output, run);
      const end = await proc.ended.catch(() => ({ type: "lost" }));
      if (run !== this.#run) return;
      this.proc = null;
      if (end.type === "exit") this.#emit({ state: "exited", code: end.code });
      else if (end.type === "signal") { const signal = SIGNALS[end.signal] || `signal ${end.signal}`; this.#emit({ state: "error", signal, msg: MEANING[signal] || signal, debug: false }); }
      else this.#emit({ state: "error", signal: "", msg: "The connection to the program was lost", debug: false });
    })();
  }

  async #startDebug(run, mode) {
    // The program needs a terminal of its own, apart from gdb's command channel. This process only keeps one open;
    // it ignores Ctrl+C so that a ^C typed for the program cannot take the terminal away.
    const tty = await this.vm.spawn("sh", ["-c", "trap '' INT; exec sleep 2147483647"], { cwd: PROJECT });
    const gdb = run === this.#run && await this.#openGdb().catch((e) => { tty.kill("SIGKILL"); throw e; });
    if (run !== this.#run) {            // Stop was pressed while these two were starting
      tty.kill("SIGKILL");
      if (gdb) this.#idle = gdb;
      return;
    }
    gdb.run = run;
    this.tty = tty; this.gdb = gdb;
    this.ttyDone = this.#pipe(tty.output, run, TTY_NOISE);
    const mi = this.mi = gdb.mi;
    await Promise.all([
      mi.send(`-file-exec-and-symbols ${BIN}`),
      mi.send(`-inferior-tty-set /dev/pts/${tty.pts}`),
      this.#tracked && mi.send(`-interpreter-exec console "source ${HEAP_PY}"`).catch(() => {}),      // again for each program: it remembers one
    ]);
    if (run !== this.#run) return;
    this.#ids = new Map();
    await this.#applyBreakpoints();
    if (run !== this.#run) return;
    await mi.send(mode === "step" ? "-exec-run --start" : "-exec-run");
    if (run === this.#run) this.#emit({ state: "running" });
  }

  // gdb takes a second to start, so one serves all sessions: the one of the last session if it is there
  async #openGdb() {
    await this.#parking;
    const was = this.#idle;
    this.#idle = null;
    if (was) return was;
    const proc = await this.vm.spawn("gdb", ["-q", "-nx", "--interpreter=mi3"], { pty: false, cwd: PROJECT });
    const gdb = { proc, run: 0, dead: false };
    const mi = gdb.mi = new Mi(proc, (r) => {
      const run = gdb.run;
      if (r.type === "exec" && r.cls === "stopped" && this.gdb === gdb && run === this.#run) this.#queue = this.#queue.then(() => this.#stopped(r.data, run)).catch((e) => this.#lost(run, e));
    });
    mi.closed.then(() => {
      gdb.dead = true;
      if (this.#idle === gdb) this.#idle = null;
      if (this.gdb === gdb) this.#lost(gdb.run, new Error("the debugger ended"));
    });
    const quiet = (cmd) => mi.send(cmd).catch(() => {});
    await Promise.all([
      mi.send("-gdb-set mi-async on"),          // lets us interrupt a running program
      mi.send("-gdb-set confirm off"),
      quiet("-gdb-set debuginfod enabled off"),
      quiet('-interpreter-exec console "maint set bfd-sharing off"'),      // a new program with the old one's size and second is still another one
      mi.send("-gdb-set startup-with-shell off"),
      mi.send(`-gdb-set backtrace limit ${STACK_MAX}`),      // also for the Python of gdb-look.js and the heap tracker
      mi.send(`-environment-cd ${PROJECT}`),
      ...(this.cpp ? [quiet("-enable-pretty-printing"), ...CPP_GDB.map((c) => quiet(`-interpreter-exec console ${miQuote(c)}`))] : []),
    ]);
    return gdb;
  }

  // after a session: the program is killed, the breakpoints go, and gdb waits for the next session. One that does
  // not answer is thrown away
  async #park(gdb) {
    const within = (p) => Promise.race([p, new Promise((_, bad) => setTimeout(() => bad(new Error("no answer")), 2000))]);
    try {
      for (let i = 0; ; i++) {
        const no = await within(gdb.mi.send('-interpreter-exec console "kill"').then(() => "", (e) => e.message));
        if (!/target is running/i.test(no)) break;      // "The program is not being run" is fine: it has ended
        if (i > 20) throw new Error(no);
        await within(gdb.mi.send("-exec-interrupt").catch(() => {}));
        await new Promise((r) => setTimeout(r, 60));
      }
      await within(gdb.mi.send("-break-delete"));
      if (!gdb.dead) this.#idle = gdb;
    } catch { gdb.proc.close().catch(() => {}); }
  }

  // gdb went away without telling us how the program ended
  #lost(run, e) {
    if (run !== this.#run || !this.mi) return;
    this.#closeDebug();
    this.#emit({ state: "error", signal: "", msg: `The debugger stopped: ${e.message}`, debug: false });
  }

  #closeDebug() {
    const { gdb, tty } = this;
    this.mi = this.gdb = this.tty = null;
    this.#frames = [];
    this.#interrupting?.(false);
    this.#interrupting = null;
    if (gdb && !gdb.dead) this.#parking = this.#park(gdb);
    if (tty) tty.kill("SIGKILL");
    return this.ttyDone;
  }

  async #applyBreakpoints() {
    const mi = this.mi, want = new Set(this.#bps.map((b) => `${b.file}:${b.line}`));
    const jobs = [];
    for (const [key, id] of this.#ids) if (!want.has(key)) { this.#ids.delete(key); jobs.push(mi.send(`-break-delete ${id}`).catch(() => {})); }
    for (const key of want) {
      if (this.#ids.has(key)) continue;
      this.#ids.set(key, 0);
      // -f: a line gdb cannot place yet stays pending instead of failing
      jobs.push(mi.send(`-break-insert -f ${miQuote(key)}`).then((r) => { if (this.#ids.has(key)) this.#ids.set(key, +r.bkpt.number); }, () => this.#ids.delete(key)));
    }
    await Promise.all(jobs);
  }

  async setBreakpoints(bps) {
    this.#bps = bps.map((b) => ({ file: b.file, line: b.line }));
    if (!this.mi) return;
    if (this.state !== "running") return this.#applyBreakpoints();
    // gdb cannot place a breakpoint in a program that is running: stop it for a moment
    const mine = await this.#interrupt();
    if (!this.mi) return;
    await this.#applyBreakpoints();
    if (mine) await this.mi.send("-exec-continue").catch(() => {});
  }

  // resolves true when the program stopped because we asked, false when it stopped (or ended) by itself first
  #interrupt() {
    if (this.#interrupting) return Promise.resolve(false);
    return new Promise((done) => {
      this.#interrupting = done;
      // Asked again until the stop arrives: in the first moments of a session gdb is busy starting the program
      // and an interrupt sent then is lost (seen on a first visit, while gdb's files were still coming in).
      // Asking a stopped program is refused by gdb and changes nothing.
      const ask = () => {
        if (this.#interrupting !== done || !this.mi) return;
        this.mi.send("-exec-interrupt").catch(() => {});
        setTimeout(ask, 700);
      };
      ask();
    });
  }

  #fileOf(f) {
    if (f.file && this.#synced.has(f.file)) return f.file;
    const full = f.fullname || "";
    return full.startsWith(PROJECT + "/") && this.#synced.has(short(full)) ? short(full) : "";
  }

  async #stopped(d, run) {
    const reason = d.reason || "";
    if (reason.startsWith("exited")) {
      const signal = reason === "exited-signalled" ? d["signal-name"] : "";
      const code = reason === "exited" ? parseInt(d["exit-code"], 8) || 0 : 0;      // gdb gives the code in octal
      await this.#closeDebug();        // first everything the program still printed
      if (run !== this.#run) return;
      this.#emit(signal ? { state: "error", signal, msg: d["signal-meaning"] || MEANING[signal] || signal, debug: false } : { state: "exited", code });
      return;
    }
    const sigint = reason === "signal-received" && d["signal-name"] === "SIGINT";
    if (this.#interrupting) {
      const done = this.#interrupting;
      this.#interrupting = null;
      done(sigint && !this.pausing);
      if (sigint && !this.pausing) return;
    }
    this.pausing = false;
    this.#thread = d["thread-id"] || "1";
    const mi = this.mi;
    const [st, ar] = await Promise.all([mi.send(`-stack-list-frames --thread ${this.#thread}`), mi.send(`-stack-list-arguments --thread ${this.#thread} --simple-values`)]);
    if (run !== this.#run) return;
    const args = ar["stack-args"] || [];
    let frames = (st.stack || []).map((f, k) => ({
      level: +f.level, fn: f.func || "??", file: this.#fileOf(f), line: +f.line || 0,
      args: (args[k]?.args || []).map((a) => (a.value == null ? a.name : `${a.name}=${a.value}`)).join(", "),
    }));
    const main = frames.findIndex((f) => f.fn === "main");
    if (main >= 0) frames = frames.slice(0, main + 1);      // what starts main() is not the programmer's business
    const cut = main < 0 && frames.length >= STACK_MAX;
    const at = frames.findIndex((f) => f.file);
    const crash = reason === "signal-received" && !sigint;
    if (at < 0 && !crash && !sigint) { await mi.send("-exec-continue").catch(() => {}); return; }    // stepped out of the program's own code: run on, as gdb's "next" does
    if (at < 0 && sigint && main < 0 && !cut) {
      // Paused before main() was reached (the system is still loading the program): go on to main's first line,
      // which is where the person who pressed Pause can see something.
      await mi.send("-break-insert -t main").catch(() => {});
      await mi.send("-exec-continue").catch(() => {});
      return;
    }
    this.#frames = frames; this.#cut = cut;
    const where = frames[at] || { file: "", line: 0, fn: frames[0]?.fn || "??" };
    const base = { file: where.file, line: where.line, fn: where.fn, frame: Math.max(at, 0) };
    if (crash) return void this.#emit({ state: "error", debug: true, signal: d["signal-name"], msg: d["signal-meaning"] || MEANING[d["signal-name"]] || "", ...base });
    this.#emit({
      state: "paused", ...base,
      reason: sigint ? "pause" : reason === "breakpoint-hit" && d.disp !== "del" ? "breakpoint" : "step",
      returned: reason === "function-finished" && d["return-value"] != null ? { fn: this.#finishing, value: d["return-value"] } : null,
    });
  }

  async resume(mode) {
    if (!this.mi || (this.state !== "paused" && this.state !== "error")) return;
    const was = this.state, frames = this.#frames, run = this.#run;
    this.#finishing = frames[0]?.fn || "";
    this.#frames = [];
    this.#emit({ state: "running" });
    const cmd = { continue: "-exec-continue", next: "-exec-next", step: "-exec-step", out: "-exec-finish" }[mode];
    try { await this.mi.send(`${cmd} --thread ${this.#thread}`); }
    catch (e) {
      // gdb refused (step out of main, for one): we are still where we were
      if (!this.mi || run !== this.#run) return;
      this.#frames = frames;
      const f = frames.find((x) => x.file) || { file: "", line: 0, fn: "??" };
      this.#emit({ state: was, debug: true, file: f.file, line: f.line, fn: f.fn, frame: Math.max(frames.indexOf(f), 0), reason: "step", returned: null, note: e.message.replace(/^"|"$/g, "") });
    }
  }

  /** Stop a running program where it is (debug), or send it Ctrl+C (run). */
  async pause() {
    if (this.#starting) await this.#starting.catch(() => {});
    if (this.state !== "running") return;
    if (this.proc) return void this.input("\x03");
    if (!this.mi) return;
    this.pausing = true;
    await this.#interrupt();
  }

  async stop() {
    this.#run++;
    const proc = this.proc;
    this.proc = null;
    if (proc) { proc.kill("SIGKILL"); proc.close().catch(() => {}); }
    if (this.mi) this.#closeDebug();
    this.state = "idle";
  }

  input(text) { const t = this.proc || this.tty; if (t) t.write(text).catch(() => {}); }
  eof() { this.input("\x04"); }

  // ---------- looking at a paused program ----------
  get #live() { return !!this.mi && (this.state === "paused" || this.state === "error"); }

  async stack() { return this.#live ? [...this.#frames.map(({ fn, args, file, line }) => ({ fn, args, file, line })), ...(this.#cut ? [{ more: true }] : [])] : []; }

  async vars(i = 0) {
    if (!this.#live || !this.#frames[i]) return { args: [], locals: [] };
    const level = this.#frames[i].level, at = `--thread ${this.#thread} --frame ${level}`;
    const list = (await this.mi.send(`-stack-list-variables ${at} --simple-values`)).variables || [];
    // a plain number is complete as it is; arrays, structs and pointers get their parts through a variable object
    const nodes = await Promise.all(list.map((v) => (v.value != null && !/^0x/.test(v.value) ? { name: v.name, type: v.type, value: v.value } : this.#tree(v.name, at))));
    return { args: nodes.filter((_, k) => list[k].arg === "1"), locals: nodes.filter((_, k) => list[k].arg !== "1") };
  }

  async watch(text, i = 0) {
    if (!this.#live || !this.#frames[i]) return { name: text, value: "", idle: true };
    return this.#tree(text, `--thread ${this.#thread} --frame ${this.#frames[i].level}`);
  }

  /** The heap tracker's log of this run: { events: [{ op, addr, size, file, line }], cut: more than CAP calls, lost:
   *  addresses of live blocks no pointer reaches | null (not checked), stack: bytes in use | null, rss: the process's
   *  peak in KB | null }, or null when there is none. Paused: as far as the program got. Ended: all of it, from the
   *  file. src/heap.js says what the events mean. */
  async heap() {
    if (!this.#tracked) return null;
    if (this.#live) {
      const r = await this.mi.send(`-cc-heap ${this.#heapEv.length} ${LIVE_MAX}`);
      for (const t of r.ev || []) {
        const [op, addr, size, file, line] = t.split(" ");
        this.#heapEv.push({ op: +op, addr: parseInt(addr, 16), size: +size, file: this.#synced.has(file) ? file : "", line: this.#synced.has(file) ? +line : 0 });
      }
      return { events: this.#heapEv, cut: +r.n > CAP, lost: r.lost ? r.lost.map((a) => parseInt(a, 16)) : null, stack: r.stack ? +r.stack : null, rss: null };
    }
    if (this.state === "running") return null;
    return (this.#final ??= this.#readHeap().catch((e) => { console.warn("the heap log could not be read", e); return null; }));
  }

  async #put(path, text) {
    const r = await this.vm.exec("sh", ["-c", 'cat > "$0"', path], { input: text });
    if (r.exitCode) throw new Error(`could not write ${path}: ${r.stderr.trim()}`);
  }

  async look() {
    if (!this.#live) return null;
    const mi = this.mi;
    this.#lookFile ??= this.#put(LOOK_PY, LOOK_PY_SOURCE);
    this.#looker ??= this.#lookFile.then(() => mi.send(`-interpreter-exec console "source ${LOOK_PY}"`));
    await this.#looker;
    const r = await mi.send(`-cc-look ${LOOK_MAX} ${this.#tracked ? 1 : 0}`);
    const ours = (f) => (this.#synced.has(f) ? f : ""), row = (x) => ({ n: x.n, v: x.v, to: x.to === "" ? null : +x.to });
    const v = (x) => ({ n: x.n, t: x.t, a: +x.a, s: +x.s, f: ours(x.f), l: +x.l, set: +x.set, rows: (x.rows || []).map(row) });
    return {
      frames: r.frames.map((f) => ({ fn: f.fn, file: ours(f.file), line: +f.line, vars: (f.vars || []).map(v) })), globals: (r.globals || []).map(v),
      ptrs: (r.ptrs || []).map((p) => ({ ...p, at: +p.at, to: +p.to, fr: +p.fr, own: +p.own, f: ours(p.f), l: +p.l, set: +p.set, tf: ours(p.tf), tl: +p.tl })),
      objs: (r.objs || []).map((o) => ({ a: +o.a, s: +o.s, t: o.t, rows: (o.rows || []).map(row) })), low: +r.low, top: +r.top,
    };
  }

  /** The address a person means by `text` in frame i: a number; a pointer or array: what it points to; any other variable: where it is. */
  async place(text, i = 0) {
    if (!this.#live || !this.#frames[i]) return null;
    if (/^(0x[0-9a-f]+|\d+)$/i.test(text)) return Number(text);
    const at = `--thread ${this.#thread} --frame ${this.#frames[i].level}`, value = (e) => this.mi.send(`-data-evaluate-expression ${at} ${miQuote(e)}`).then((r) => r.value);
    await value(text);                // says what is wrong with it
    const v = await this.mi.send(`-var-create ${at} - * ${miQuote(text)}`);
    this.mi.send(`-var-delete ${v.name}`).catch(() => {});
    return Number(await value(`(unsigned long)${/[*\]]$|\(\*\)/.test(v.type) ? "" : "&"}(${text})`));
  }

  async memory(addr, n) {
    if (!this.#live) return null;
    const out = new Array(n).fill(null);
    const read = async (a, k) => {
      const r = await this.mi.send(`-data-read-memory-bytes 0x${a.toString(16)} ${k}`);
      for (const m of r.memory || []) for (let j = 0, o = parseInt(m.begin, 16) - addr; j < m.contents.length; j += 2, o++) if (o >= 0 && o < n) out[o] = parseInt(m.contents.slice(j, j + 2), 16);
    };
    // gdb gives nothing at all when it cannot read the first byte: what is readable begins at a page
    for (let a = addr; a < addr + n;) {
      const end = Math.min((Math.floor(a / 4096) + 1) * 4096, addr + n);
      await read(a, end - a).catch(() => {});
      a = end;
    }
    return out;
  }

  async poke(addr, bytes) {
    if (this.#live) await this.mi.send(`-data-write-memory-bytes 0x${addr.toString(16)} ${bytes.map((b) => b.toString(16).padStart(2, "0")).join("")}`);
  }

  async maps() {
    if (!this.#live) return null;
    const pid = (await this.mi.send("-list-thread-groups")).groups?.[0]?.pid;
    const r = await this.vm.exec("cat", [`/proc/${+pid}/maps`]);
    return r.stdout.split("\n").map((l) => /^([0-9a-f]+)-([0-9a-f]+) (\S+) \S+ \S+ \S+ *(.*)$/.exec(l)).filter(Boolean).map((m) => ({ from: parseInt(m[1], 16), to: parseInt(m[2], 16), perm: m[3], name: m[4] }));
  }

  async #readHeap() {
    const b = (await this.vm.exec("sh", ["-c", READ_LOG, HEAP_LOG], { encoding: "buffer" })).stdout;
    if (b.byteLength < 32) return null;
    const dv = new DataView(b.buffer, b.byteOffset, b.byteLength), q = (o) => Number(dv.getBigUint64(o, true));
    const ev = [];
    for (let o = 32; o + 32 <= b.byteLength; o += 32) ev.push([q(o), q(o + 8), q(o + 16), q(o + 24) - q(8) - 4]);      // the call, not the line after it
    const pcs = [...new Set(ev.map((e) => e[3]))].filter((p) => p > 0), where = new Map();
    if (pcs.length) {
      const out = (await this.vm.exec("addr2line", ["-e", BIN, ...pcs.map((p) => "0x" + p.toString(16))])).stdout.split("\n");
      pcs.forEach((p, i) => { const m = /^(.*):(\d+)/.exec(out[i] || ""), f = m ? short(m[1]) : ""; if (this.#synced.has(f)) where.set(p, { file: f, line: +m[2] }); });
    }
    return { events: ev.map(([op, addr, size, pc]) => ({ op, addr, size, ...(where.get(pc) || { file: "", line: 0 }) })), cut: q(0) > CAP, lost: null, stack: null, rss: q(16) || null };
  }

  /** What gcc thinks may be used before it is set: its uninitialized warnings from two extra passes whose output is
   *  thrown away. -O2 lets it follow values through loops and pointers; -fanalyzer follows the paths. */
  async unset(files, flags = DEFAULT_FLAGS) {
    await Promise.all([this.#sync(files), this.ready]);
    const sources = files.map((f) => f.name).filter(isC);
    if (!sources.length) return [];
    const run = (extra) => this.vm.exec("gcc", [...flags.split(/\s+/).filter(Boolean), ...extra, "-fdiagnostics-color=never", "-fdiagnostics-path-format=none", "-Wno-error", "-o", "/dev/null", ...sources, SHIM, "-lm"], { cwd: PROJECT });
    const seen = new Set(), out = [];
    for (const r of [await run(["-O2", "-Wall"]), await run(["-O0", "-fanalyzer"])]) {
      for (const d of parseDiagnostics(r.stderr, false)) {
        const key = d.file + ":" + d.line + ":" + (/'([^']+)'/.exec(d.msg) || [])[1];      // the two passes say the same thing in other words
        if (d.sev !== "warning" || !/\[-W(maybe-uninitialized|uninitialized|analyzer-use-of-uninitialized-value)\]$/.test(d.msg) || seen.has(key)) continue;
        seen.add(key);
        out.push(d);
      }
    }
    return out.sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line);
  }

  async #tree(expr, at) {
    const mi = this.mi;
    let v;
    try { v = await mi.send(`-var-create ${at} - * ${miQuote(expr)}`); }
    catch {
      // -var-create only says "unable to create variable object"; the plain evaluation says why
      try { await mi.send(`-data-evaluate-expression ${at} ${miQuote(expr)}`); return { name: expr, error: "This value cannot be shown" }; }
      catch (e) { return { name: expr, error: e.message }; }
    }
    try { return await this.#node(v, expr, expr, at, 0); }
    catch (e) { return { name: expr, error: e.message }; }
    finally { mi.send(`-var-delete ${v.name}`).catch(() => {}); }
  }

  async #node(v, name, expr, at, depth) {
    const type = v.type || "", node = { name, type, value: v.value ?? "" };
    const n = +v.numchild || (v.dynamic === "1" && v.has_more === "1" ? 1 : 0);      // a value of the C++ library, shown its own way: it does not say how many
    const text = /\bchar \[\d+\]$/.test(type);
    if (text && expr) node.value = await this.mi.send(`-data-evaluate-expression ${at} ${miQuote(expr)}`).then((r) => r.value, () => node.value);     // "Hello" instead of [20]
    // no parts, deep enough, or a char pointer (its value already shows the text)
    if (!n || depth >= MAX_DEPTH || /\bchar \*$/.test(type)) return node;
    // gdb makes a part for every element, also when it is asked for the first few (500,000 take half a minute): of a big
    // array it is shown only the short one at its start. One that is not in memory (a register, -O2) has no such thing.
    let from = v;
    if (n > MAX_KIDS && /^\[/.test(v.value)) {
      const { path_expr } = await this.mi.send(`-var-info-path-expression ${miQuote(v.name)}`);
      if (!EFFECT.test(path_expr)) from = await this.mi.send(`-var-create ${at} - * ${miQuote(`(${path_expr})[0]@${MAX_KIDS}`)}`).catch(() => v);
    }
    let more = false;
    const list = async (name) => {
      const r = await this.mi.send(`-var-list-children --all-values ${miQuote(name)} 0 ${MAX_KIDS}`), out = [];
      more ||= v.dynamic === "1" && r.has_more === "1";
      // C++: gdb puts the members of a class under "public" and "private"; the pointer to its virtual functions is not the programmer's
      for (const c of r.children || []) if (!c.type && /^(public|private|protected)$/.test(c.exp)) out.push(...await list(c.name)); else if (!/^_vptr\b/.test(c.exp)) out.push(c);
      return out;
    };
    const kids = await list(from.name);
    try { node.kids = await Promise.all(kids.map((c) => this.#node(c, c.exp, "", at, depth + 1))); }
    finally { if (from !== v) this.mi.send(`-var-delete ${from.name}`).catch(() => {}); }
    if (v.displayhint === "map") node.kids = node.kids.filter((_, i) => i % 2).map((x, i) => ({ ...x, name: `[${node.kids[2 * i].value || "…"}]` }));      // key, value, key, value
    if (more) node.kids.push({ name: "…", type: "", value: "more" });
    if (n > kids.length) node.kids.push({ name: "…", type: "", value: `${n - kids.length} more` });
    if (/^[[{]/.test(node.value)) { node.value = ""; node.st = kids.some((c) => !/^\[?\d+\]?$/.test(c.exp)); }    // an array or struct is its parts
    return node;
  }
}
