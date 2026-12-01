// The real thing: gcc builds the program and gdb steps it, inside the unkernel guest.
// Nothing here touches the page, so the same file runs under Node for the tests.
//
// Engine contract (the lite engine has the same one):
//   build(files) -> { ok, diags: [{ file, line, col, sev, msg }], log }
//   start(mode, bps)   mode: "run" | "continue" (debug to the first breakpoint) | "step" (debug, stop at main)
//   resume(mode)       "continue" | "next" | "step" | "out"
//   pause(), stop(), input(text), eof(), setBreakpoints(bps)
//   stack() -> [{ fn, args, file, line }]      vars(i) -> { args, locals }      watch(text, i) -> node
//   on.output(text), on.state({ state: "running" | "paused" | "exited" | "error", ... })
import { parseMi, miQuote } from "./mi.js";

export const PROJECT = "/home/user/project";
const BIN = "/tmp/prog";
// The defaults make gcc 15 here accept what the gcc of a school PC (Code::Blocks, gcc 13 or older) accepts:
//   -std=gnu17      gcc 15 would use C23, where `int f();` means "no arguments" and old code stops compiling
//   -fpermissive    `main()` without a type, a call without a declaration: warnings, as they were before gcc 14
//   -fsigned-char   plain char is unsigned on arm64 and signed on a PC; `char c = getchar(); c != EOF` would never end
export const DEFAULT_FLAGS = "-Wall -std=gnu17 -fpermissive -fsigned-char";
const FIXED_FLAGS = ["-g", "-O0", "-fdiagnostics-color=never"];
const SIGNALS = { 2: "SIGINT", 4: "SIGILL", 6: "SIGABRT", 7: "SIGBUS", 8: "SIGFPE", 9: "SIGKILL", 11: "SIGSEGV", 13: "SIGPIPE", 15: "SIGTERM" };
const MEANING = { SIGINT: "Interrupt", SIGILL: "Illegal instruction", SIGABRT: "Aborted", SIGBUS: "Bus error", SIGFPE: "Arithmetic exception", SIGKILL: "Killed", SIGSEGV: "Segmentation fault", SIGPIPE: "Broken pipe", SIGTERM: "Terminated" };
const MAX_KIDS = 100, MAX_DEPTH = 3;
// gdb writes this into the program's terminal: the terminal already belongs to the process that holds it open
const TTY_NOISE = /^&"warning: GDB: Failed to set controlling terminal: [^\r\n]*\r?\n/;
// Linked into every program. Alpine's C library keeps a line without its newline in a buffer, so the prompt of
// printf("Number: "); scanf(...) would show only after the answer. A Windows console shows it at once; so do we.
const SHIM = "/tmp/.cc-stdout.o";
const SHIM_SOURCE = "#include <stdio.h>\n__attribute__((constructor)) static void cc_stdout_unbuffered(void) { setvbuf(stdout, 0, _IONBF, 0); }\n";

const short = (path) => (path.startsWith(PROJECT + "/") ? path.slice(PROJECT.length + 1) : path);

/** gcc's and ld's messages -> the list under "Build messages". */
export function parseDiagnostics(text, failed) {
  const diags = [];
  for (const line of text.split("\n")) {
    // main.c:5:12: error: expected ';' before 'return'
    let m = /^([^\s:][^:]*):(\d+):(?:(\d+):)? (fatal error|error|warning|note): (.*)$/.exec(line);
    if (m) { diags.push({ file: short(m[1]), line: +m[2], col: +m[3] || 0, sev: m[4] === "fatal error" ? "error" : m[4], msg: m[5] }); continue; }
    // .../ld: /home/user/project/main.c:5:(.text+0x18): undefined reference to `foo'   (ld knows the line thanks to -g)
    m = /^(?:\S*\bld: )?([^\s:][^:]*):(\d+):\([^)]*\): (.*)$/.exec(line);
    if (m) { diags.push({ file: short(m[1]), line: +m[2], col: 0, sev: "error", msg: m[3] }); continue; }
    m = /^(?:\S*\bld: )?[^\s:][^:]*\.o:\([^)]*\): (.*)$/.exec(line) || /^(?:\S*\bld|collect2|gcc|cc1): (?:fatal error: |error: )?(.*)$/.exec(line);
    if (m && !/ld returned \d+ exit status|in function /.test(m[1])) diags.push({ file: "", line: 0, col: 0, sev: "error", msg: m[1] });
  }
  if (failed && !diags.some((d) => d.sev === "error")) diags.push({ file: "", line: 0, col: 0, sev: "error", msg: text.trim().split("\n").pop() || "the compiler failed without a message" });
  return diags;
}

async function* textLines(stream) {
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
  #synced = new Map();  // file name -> the text the guest has
  #bps = [];            // what the page wants
  #ids = new Map();     // "file:line" -> gdb's breakpoint number
  #frames = [];
  #thread = "1";
  #finishing = "";      // the function a "step out" is leaving
  #interrupting = null; // settles when the stop we asked for arrives
  #queue = Promise.resolve();
  #starting = null;     // the start that is under way
  #run = 0;             // counts sessions, so an old one that ends late changes nothing

  /** vm: an unkernel kernel handle. on: { output(text), state(s) }. */
  constructor(vm, on = {}) {
    this.vm = vm; this.on = on;
    // Compiled once per boot, and at once: this also loads gcc and the linker from the image before the first Build.
    // Nothing here starts gdb: the debugger's files are fetched when it is first used (image/hot-gdb.txt).
    this.ready = (async () => {
      const cc = await vm.exec("gcc", ["-c", "-O1", "-x", "c", "-", "-o", SHIM], { input: SHIM_SOURCE });
      const ld = cc.exitCode ? cc : await vm.exec("gcc", ["-x", "c", "-", "-x", "none", SHIM, "-o", "/tmp/.cc-warm", "-lm"], { input: "int main(void) { return 0; }\n" });
      if (ld.exitCode) throw new Error(`gcc does not work in this guest: ${(cc.stderr + ld.stderr).trim().slice(0, 400)}`);
    })();
    this.ready.catch(() => {});
  }

  #emit(s) { this.state = s.state; this.on.state?.(s); }

  // ---------- build ----------
  /** flags: the user's own gcc options as one line (default DEFAULT_FLAGS); they come after ours, so -O2 or -std=c23 win. */
  async build(files, flags = DEFAULT_FLAGS) {
    await Promise.all([this.#sync(files), this.ready]);
    const sources = files.map((f) => f.name).filter((n) => /\.c$/i.test(n));
    if (!sources.length) return { ok: false, log: "", diags: [{ file: "", line: 0, col: 0, sev: "error", msg: "There is no .c file to compile" }] };
    // gcc gets the options as separate arguments, never through a shell
    const args = [...FIXED_FLAGS, ...flags.split(/\s+/).filter(Boolean), "-o", BIN, ...sources, SHIM, "-lm"];
    const r = await this.vm.exec("gcc", args, { cwd: PROJECT });
    const failed = r.exitCode !== 0;
    return { ok: !failed, diags: parseDiagnostics(r.stderr, failed), log: `$ gcc ${args.join(" ")}\n${r.stderr}${r.stdout}` };
  }

  // The project folder in the guest holds exactly the editor's files (and whatever the program wrote next to them).
  // Written through the guest, not through a host mount: a mounted file can show its old text for up to a second.
  async #sync(files) {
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
    const gdb = run === this.#run && await this.vm.spawn("gdb", ["-q", "-nx", "--interpreter=mi3", BIN], { pty: false, cwd: PROJECT }).catch((e) => { tty.kill("SIGKILL"); throw e; });
    if (run !== this.#run) {            // Stop was pressed while these two were starting
      tty.kill("SIGKILL");
      if (gdb) gdb.close().catch(() => {});
      return;
    }
    this.tty = tty; this.gdb = gdb;
    this.ttyDone = this.#pipe(tty.output, run, TTY_NOISE);
    const mi = this.mi = new Mi(gdb, (r) => {
      if (r.type === "exec" && r.cls === "stopped" && run === this.#run) this.#queue = this.#queue.then(() => this.#stopped(r.data, run)).catch((e) => this.#lost(run, e));
    });
    mi.closed.then(() => this.#lost(run, new Error("the debugger ended")));
    const quiet = (cmd) => mi.send(cmd).catch(() => {});
    await Promise.all([
      mi.send("-gdb-set mi-async on"),          // lets us interrupt a running program
      mi.send("-gdb-set confirm off"),
      quiet("-gdb-set debuginfod enabled off"),
      mi.send("-gdb-set startup-with-shell off"),
      mi.send(`-inferior-tty-set /dev/pts/${tty.pts}`),
      mi.send(`-environment-cd ${PROJECT}`),
    ]);
    this.#ids = new Map();
    await this.#applyBreakpoints();
    await mi.send(mode === "step" ? "-exec-run --start" : "-exec-run");
    if (run === this.#run) this.#emit({ state: "running" });
  }

  // gdb went away without telling us how the program ended
  #lost(run, e) {
    if (run !== this.#run || !this.mi) return;
    this.#closeDebug();
    this.#emit({ state: "error", signal: "", msg: `The debugger stopped: ${e.message}`, debug: false });
  }

  #closeDebug() {
    const { mi, gdb, tty } = this;
    this.mi = this.gdb = this.tty = null;
    this.#frames = [];
    this.#interrupting?.(false);
    this.#interrupting = null;
    if (mi) mi.send("-gdb-exit").catch(() => {});
    if (tty) tty.kill("SIGKILL");
    if (gdb) setTimeout(() => gdb.close().catch(() => {}), 200);     // after it had the chance to leave by itself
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
    const at = frames.findIndex((f) => f.file);
    const crash = reason === "signal-received" && !sigint;
    if (at < 0 && !crash && !sigint) { await mi.send("-exec-continue").catch(() => {}); return; }    // stepped out of the program's own code: run on, as gdb's "next" does
    if (at < 0 && sigint && main < 0) {
      // Paused before main() was reached (the system is still loading the program): go on to main's first line,
      // which is where the person who pressed Pause can see something.
      await mi.send("-break-insert -t main").catch(() => {});
      await mi.send("-exec-continue").catch(() => {});
      return;
    }
    this.#frames = frames;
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
    const was = this.state, frames = this.#frames;
    this.#finishing = frames[0]?.fn || "";
    this.#frames = [];
    this.#emit({ state: "running" });
    const cmd = { continue: "-exec-continue", next: "-exec-next", step: "-exec-step", out: "-exec-finish" }[mode];
    try { await this.mi.send(`${cmd} --thread ${this.#thread}`); }
    catch (e) {
      // gdb refused (step out of main, for one): we are still where we were
      if (!this.mi) return;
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

  async stack() { return this.#live ? this.#frames.map(({ fn, args, file, line }) => ({ fn, args, file, line })) : []; }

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
    const n = +v.numchild || 0;
    const text = /\bchar \[\d+\]$/.test(type);
    if (text && expr) node.value = await this.mi.send(`-data-evaluate-expression ${at} ${miQuote(expr)}`).then((r) => r.value, () => node.value);     // "Hello" instead of [20]
    // no parts, deep enough, or a char pointer (its value already shows the text)
    if (!n || depth >= MAX_DEPTH || /\bchar \*$/.test(type)) return node;
    const kids = (await this.mi.send(`-var-list-children --all-values ${miQuote(v.name)} 0 ${MAX_KIDS}`)).children || [];
    node.kids = await Promise.all(kids.map((c) => this.#node(c, c.exp, "", at, depth + 1)));
    if (n > kids.length) node.kids.push({ name: "…", type: "", value: `${n - kids.length} more` });
    if (/^[[{]/.test(node.value)) { node.value = ""; node.st = kids.some((c) => !/^\d+$/.test(c.exp)); }    // an array or struct is its parts
    return node;
  }
}
