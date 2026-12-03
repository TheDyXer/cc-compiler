// The fallback engine: the small C interpreter (cc-lite.js next to this file, global CC), behind the same contract as
// engine-gcc.js. It needs nothing from the browser but JavaScript, so it runs where the real compiler cannot.
export const LITE_LIMITS = "union, long long, malloc, files (fopen), goto, function pointers and arrays whose size is a variable";

export class LiteEngine {
  name = "lite";
  state = "idle";
  ready = Promise.resolve();
  version = ["small C interpreter"];
  #prog = null;
  #ses = null;
  #timer = 0;

  /** CC: the interpreter. on: { output(text), clear(), state(s) }. */
  constructor(CC, on = {}) { this.CC = CC; this.on = on; }

  #emit(s) { this.state = s.state; this.on.state?.(s); }

  async build(files) {
    this.#prog = this.CC.compile(files);
    return { ok: this.#prog.ok, log: "", diags: this.#prog.diags.map((d) => ({ file: d.file, line: d.line, col: 0, sev: d.sev, msg: d.msg })) };
  }

  async start(mode, bps = []) {
    await this.stop();
    this.#ses = new this.CC.Session(this.#prog, { onOutput: (t) => this.on.output?.(t), onClear: () => this.on.clear?.() });
    this.#ses.setBreakpoints(bps);
    this.#after(this.#ses.start(mode));
  }

  // the interpreter runs in slices of a few milliseconds, so the page stays alive
  #after(r) {
    clearTimeout(this.#timer);
    const ses = this.#ses;
    if (!ses) return;
    if (r.state === "running") { this.#emit({ state: "running" }); this.#timer = setTimeout(() => this.#after(ses.pump()), 0); }
    else if (r.state === "input") this.#emit({ state: "running", waiting: true });
    else if (r.state === "paused") this.#emit({ state: "paused", file: r.file, line: r.line, fn: r.fn, frame: 0, reason: r.reason === "breakpoint" ? "breakpoint" : "step", returned: r.returned || null });
    else if (r.state === "exited") { this.#ses = null; this.#emit({ state: "exited", code: r.code }); }
    else if (r.state === "error") {
      const debug = !!ses.debug;
      if (!debug) this.#ses = null;
      this.#emit({ state: "error", debug, signal: r.signal, msg: r.msg, file: r.file, line: r.line, fn: r.fn, frame: 0 });
    }
  }

  async resume(mode) { if (this.#ses && this.state === "paused") this.#after(this.#ses.resume(mode)); }
  async pause() { /* shortcut: not in the interpreter; the page hides the key for this engine */ }
  async stop() { clearTimeout(this.#timer); this.#ses = null; this.state = "idle"; }
  async setBreakpoints(bps) { this.#ses?.setBreakpoints(bps); }

  // there is no terminal here to echo what was typed, so we print it ourselves
  input(text) {
    const ses = this.#ses;
    if (!ses || ses.state !== "input") return;
    this.on.output?.(text);
    ses.provideInput(text);
    this.#after(ses.pump());
  }
  eof() {
    const ses = this.#ses;
    if (!ses || ses.state !== "input") return;
    this.on.output?.("^Z\n");
    ses.endInput();
    this.#after(ses.pump());
  }

  get #live() { return !!this.#ses && (this.#ses.state === "paused" || this.#ses.state === "error"); }
  async stack() { return this.#live ? this.#ses.stack() : []; }
  async vars(i = 0) { return this.#live ? this.#ses.vars(i) : { args: [], locals: [] }; }
  async watch(text, i = 0) { return this.#live ? this.#ses.watch(text, i) : { name: text, value: "", idle: true }; }
  // the memory tools need the real gcc: the interpreter has no malloc (LITE_LIMITS), and no gcc to ask
  async heap() { return null; }
  async unset() { return null; }
  async check() { return null; }
}
