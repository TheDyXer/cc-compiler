// One line of gdb's machine interface (GDB/MI) -> a plain object.
// Grammar: gdb manual, "GDB/MI Output Syntax". Lists of `name=value` keep only the values
// (stack=[frame={..},frame={..}] becomes an array of frames).
const KIND = { "^": "result", "*": "exec", "+": "status", "=": "notify", "~": "console", "@": "target", "&": "log" };
const ESC = { n: "\n", t: "\t", r: "\r", '"': '"', "\\": "\\", a: "\x07", b: "\b", f: "\f", v: "\v", e: "\x1b" };
const utf8 = new TextDecoder();

export function parseMi(line) {
  line = line.replace(/\r$/, "");
  if (/^\(gdb\)\s*$/.test(line)) return { type: "prompt" };
  const m = /^(\d*)([\^*+=~@&])/.exec(line);
  if (!m) return { type: "raw", text: line };
  let i = m[0].length;
  const fail = (what) => { throw new SyntaxError(`MI: ${what} at ${i} in: ${line.slice(0, 200)}`); };

  function cstring() {
    if (line[i] !== '"') fail('expected "');
    let out = "", bytes = [];
    // gdb writes the bytes of a non-ASCII character as octal escapes, one per byte
    const flush = () => { if (bytes.length) { out += utf8.decode(new Uint8Array(bytes)); bytes = []; } };
    for (i++; i < line.length; i++) {
      const c = line[i];
      if (c === '"') { i++; flush(); return out; }
      if (c !== "\\") { flush(); out += c; continue; }
      const oct = /^[0-7]{1,3}/.exec(line.slice(i + 1, i + 4));
      if (oct) { bytes.push(parseInt(oct[0], 8)); i += oct[0].length; continue; }
      flush();
      const e = line[++i];
      out += e in ESC ? ESC[e] : e;
    }
    fail("string without an end");
  }
  function value() {
    const c = line[i];
    if (c === '"') return cstring();
    if (c === "{") { i++; const t = line[i] === "}" ? {} : results("}"); i++; return t; }
    if (c === "[") {
      i++;
      const list = [];
      while (line[i] !== "]") {
        if (i >= line.length) fail("list without an end");
        if (/[a-zA-Z_-]/.test(line[i])) { name(); i++; }      // name=value inside a list: the value is what counts
        list.push(value());
        if (line[i] === ",") i++;
      }
      i++;
      return list;
    }
    fail("unexpected character");
  }
  function name() {
    const at = i;
    while (i < line.length && line[i] !== "=") i++;
    if (i >= line.length) fail("name without a value");
    return line.slice(at, i);
  }
  function results(end) {
    const obj = {};
    for (;;) {
      const k = name();
      i++;
      obj[k] = value();
      if (line[i] === ",") { i++; continue; }
      if (end ? line[i] === end : i >= line.length) return obj;
      fail("expected , or the end");
    }
  }

  const type = KIND[m[2]];
  if (type === "console" || type === "target" || type === "log") return { type, text: cstring() };
  const comma = line.indexOf(",", i);
  const cls = line.slice(i, comma < 0 ? undefined : comma);
  i = comma < 0 ? line.length : comma + 1;
  return { type, token: m[1] ? +m[1] : null, cls, data: comma < 0 ? {} : results("") };
}

/** A C expression as one MI argument. A line break would end the command and start another, so it becomes a space. */
export const miQuote = (s) => '"' + String(s).replace(/[\r\n]+/g, " ").replace(/[\\"]/g, "\\$&") + '"';
