// What a program prints to its terminal -> plain text for the console panel.
// A line-oriented view: \r, backspace, "erase line" and "clear screen" work; colours are dropped.
// shortcut: no cursor addressing, so full-screen programs (ncurses) do not draw; upgrade to a real terminal
// emulator (xterm.js) if people ask for them.
export class TermBuffer {
  #line = "";      // the line the cursor is on
  #col = 0;
  #pending = "";   // the start of an escape sequence that was cut by the end of a chunk

  /** sink: { append(text) for finished lines, line(text) for the current one, clear() }. */
  constructor(sink) { this.sink = sink; }

  clear() { this.#line = ""; this.#col = 0; this.#pending = ""; this.sink.clear(); }

  write(chunk) {
    let s = this.#pending + chunk, done = "";
    this.#pending = "";
    const put = (text) => {       // at the cursor, over what is there
      this.#line = this.#line.slice(0, this.#col) + text + this.#line.slice(this.#col + text.length);
      this.#col += text.length;
    };
    for (let i = 0; i < s.length;) {
      const c = s[i];
      if (c === "\n") { done += this.#line + "\n"; this.#line = ""; this.#col = 0; i++; }
      else if (c === "\r") { this.#col = 0; i++; }
      else if (c === "\b") { this.#col = Math.max(0, this.#col - 1); i++; }
      else if (c === "\x07" || c === "\x00") i++;
      else if (c === "\x1b") {
        // CSI: ESC [ params final. OSC: ESC ] text BEL (or ESC \). Anything else: ESC and one more character.
        const m = /^\x1b\[([0-9;?]*)([ -/]*)([@-~])/.exec(s.slice(i, i + 32)) || /^\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/.exec(s.slice(i)) || /^\x1b[^[\]]/.exec(s.slice(i, i + 2));
        if (!m) {
          if (s.length - i < 32) { this.#pending = s.slice(i); break; }     // not all of it has arrived yet
          i++;
          continue;
        }
        i += m[0].length;
        const final = m[3], arg = m[1] || "";
        if ((final === "J" && (arg === "2" || arg === "3")) || m[0] === "\x1bc") { done = ""; this.#line = ""; this.#col = 0; this.sink.clear(); }
        else if (final === "K") this.#line = arg === "2" ? "" : arg === "1" ? " ".repeat(this.#col) + this.#line.slice(this.#col) : this.#line.slice(0, this.#col);
        else if (final === "G") this.#col = Math.max(0, (parseInt(arg, 10) || 1) - 1);
      } else {
        let j = i + 1;
        while (j < s.length && s.charCodeAt(j) >= 32 && s[j] !== "\x1b") j++;
        put(c === "\t" ? " ".repeat(8 - (this.#col % 8)) : s.slice(i, j));
        i = c === "\t" ? i + 1 : j;
      }
    }
    if (done) this.sink.append(done);
    this.sink.line(this.#line);
  }
}
