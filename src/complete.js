// Suggestions while typing. What can stand at the caret is decided by gcc, not guessed here: it gets the code above the
// caret with one line for each name we know of, and its messages say which of them exist there and of what type.
// The first half needs no page and is tested under Node; startSuggest() at the end is the list on the screen.
const KEYWORDS = "auto break case char const continue default do double else enum extern float for goto if inline int long register return short signed sizeof static struct switch typedef union unsigned void volatile while".split(" ");
const CPP_KEYWORDS = "alignas alignof bool catch char16_t char32_t class concept consteval constexpr constinit const_cast co_await co_return co_yield decltype delete dynamic_cast explicit export false friend mutable namespace new noexcept nullptr operator private protected public reinterpret_cast requires static_assert static_cast template this thread_local throw true try typeid typename using virtual wchar_t".split(" ");
const DIRECTIVES = "define elif else endif error if ifdef ifndef include pragma undef".split(" ");
// the test checks that the image has all of them
export const HEADERS = "assert complex ctype dirent errno fcntl fenv float getopt inttypes iso646 limits locale math poll pthread sched semaphore setjmp signal stdalign stdarg stdatomic stdbool stddef stdint stdio stdlib stdnoreturn string strings sys/mman sys/stat sys/time sys/types sys/wait tgmath threads time uchar unistd wchar wctype".split(" ").map((h) => h + ".h");
export const CPP_HEADERS = "algorithm array bitset cctype cfloat chrono climits cmath complex cstddef cstdint cstdio cstdlib cstring ctime deque exception filesystem fstream functional iomanip iostream iterator limits list map memory mutex numeric optional queue random regex set sstream stack stdexcept string string_view thread tuple typeinfo unordered_map unordered_set utility variant vector".split(" ");
const MAX_WORDS = 400;           // names asked about at once; an unknown one costs gcc about a millisecond

const TOKEN = /(\/\/(?:\\\n|[^\n])*)|(\/\*[\s\S]*?(?:\*\/|$(?![\s\S])))|("(?:\\[\s\S]|[^"\\\n])*"?|'(?:\\[\s\S]|[^'\\\n])*'?)|(^[ \t]*#(?:\\\n|[^\n])*)|([A-Za-z_]\w*)|(\d[\w.]*)|\n|[^\S\n]+|[^]/gm;
const spaces = (s) => s.replace(/[^\n]/g, " ");
const tokens = (text) => text.matchAll(TOKEN);
const closed = (s) => s.length > 1 && s.endsWith(s[0]) && !/(^|[^\\])(\\\\)*\\.$/.test(s);      // a string with its end

/** What is typed at `pos`: { kind, from, prefix, ... }, or null where there is nothing to suggest.
 *  kind: "word" | "member" (expr, op) | "tag" (word: struct, union or enum) | "directive" | "include" (quote).
 *  above + close: the code up to the statement at the caret, and the braces that end what it leaves open; body: is it inside a function? */
export function context(text, pos) {
  const head = text.slice(0, pos);
  let clean = "", prev = "", word = "", stmt = 0, comma = -1, began = false, ifs = 0;
  const stack = [];              // open brackets: { k: "block" | "struct" | "list" | "for" | "paren", control, semis, semi, comma }
  const top = () => stack[stack.length - 1], flat = () => !stack.length || top().k === "block", next = (i) => { stmt = i; comma = -1; began = false; };
  for (const m of tokens(head)) {
    const t = m[0], i = m.index, end = i + t.length;
    if (m[1] || m[2] || m[4]) clean += spaces(t);
    else clean += m[3] ? '"' + spaces(t.slice(1)) : t;
    if (m[1] || m[2]) { if (end === pos && (m[1] || !(t.length > 3 && t.endsWith("*/")))) return null; continue; }
    if (m[3] && end === pos && !closed(t) || m[6] && end === pos) return null;      // in a string, in a number
    if (m[4]) {
      if (end === pos) return directive(t, pos);
      if (/^\s*#\s*if/.test(t)) ifs++; else if (/^\s*#\s*endif/.test(t)) ifs--;
      if (!began) next(end);
      continue;
    }
    if (!t.trim()) continue;
    if (t === "{") {
      const s = clean.slice(stmt, i), k = !flat() ? (top().k === "struct" ? "struct" : "list") : /\b(struct|union|enum)(\s+\w+)?\s*$/.test(s) ? "struct" : /(=|,|\breturn\b)\s*(\([^()]*\)\s*)?$/.test(s) ? "list" : "block";
      stack.push({ k });
      if (k === "block") next(end);
    } else if (t === "}") {
      while (stack.length && /for|paren/.test(top().k)) stack.pop();
      if (stack.pop()?.k === "block") next(end);
    } else if (t === "(" || t === "[") stack.push({ k: t === "(" && word === "for" && prev === word ? "for" : "paren", control: t === "(" && prev === word && /^(for|if|while|switch)$/.test(word), semis: 0, comma: -1 });
    else if (t === ")" || t === "]") {
      if (stack.length && /for|paren/.test(top().k)) { const was = stack.pop(); if (was.control && flat()) next(end); }
    } else if (t === ";") {
      if (stack.length && top().k === "for" && top().semis < 2) { top().semis++; top().semi = end; }
      else if (!stack.length || !/struct|list/.test(top().k)) {          // a bracket left open ends here too
        while (stack.length && !flat()) stack.pop();
        next(end);
      }
    } else if (t === ",") { if (flat()) comma = i; else if (top().k === "for" && !top().semis) top().comma = i; }
    if (!/^[;{}]$/.test(t)) began = true;
    prev = t;
    if (m[5]) word = t;
  }
  const m = /\b[A-Za-z_]\w*$/.exec(clean), from = m ? m.index : pos, prefix = m ? m[0] : "";
  const before = clean.slice(0, from), blocks = stack.filter((f) => f.k === "block").length, open = stack[stack.map((f) => f.k).lastIndexOf("block") + 1];
  let above = head.slice(0, stmt);
  if (open?.k === "for" && open.semis) above = head.slice(0, open.semi) + (open.semis === 1 ? ";)" : ")");
  else if (open?.k === "for" && open.comma > stmt) above = head.slice(0, open.comma) + ";;)";
  else if (comma > stmt && open?.k !== "for") above = head.slice(0, comma) + ";";
  const r = { kind: "word", from, prefix, above, close: "}".repeat(blocks) + "\n#endif".repeat(Math.max(0, ifs)) + "\n", body: blocks > 0, types: open?.k === "struct" };
  const tag = /\b(struct|union|enum)\s+$/.exec(before);
  if (tag) return { ...r, kind: "tag", word: tag[1] };
  const op = /(->|\.)\s*$/.exec(before);
  if (op && before[op.index - 1] !== ".") {
    const expr = operand(before.slice(0, op.index));
    return expr ? { ...r, kind: "member", op: op[1], expr } : null;
  }
  if (/\.\s*$/.test(before)) return null;
  return r;
}
function directive(line, pos) {
  let m = /^\s*#\s*([a-z]*)$/.exec(line);
  if (m) return { kind: "directive", from: pos - m[1].length, prefix: m[1] };
  m = /^\s*#\s*include\s*([<"])([\w./+-]*)$/.exec(line);
  return m ? { kind: "include", quote: m[1], from: pos - m[2].length, prefix: m[2] } : null;
}
// what a . or -> at the end of `s` belongs to: names, calls and indexes joined by . and ->, backwards from the end
function operand(s) {
  let i = s.trimEnd().length;
  for (;;) {
    const end = i;
    while (i > 0 && /[)\]]/.test(s[i - 1])) {
      let n = 0, j = i;
      while (j > 0) { const c = s[--j]; if (/[)\]]/.test(c)) n++; else if (/[([]/.test(c) && !--n) break; }
      if (n) return "";
      i = j;
      while (i > 0 && /\s/.test(s[i - 1])) i--;
    }
    const w = /\b[A-Za-z_]\w*$/.exec(s.slice(0, i));
    if (w && !KEYWORDS.includes(w[0])) i = w.index;
    else if (i === end) return "";
    else if (w) { while (/\s/.test(s[i])) i++; break; }          // return (x).
    const link = /(->|\.)\s*$/.exec(s.slice(0, i));
    if (!link) break;
    i = link.index;
    while (i > 0 && /\s/.test(s[i - 1])) i--;
  }
  return s.slice(i).trim().replace(/\s+/g, " ");
}

/** The names to ask gcc about: those above the caret, the nearest first, then those of the project's other files. */
export function words(files, name, pos) {
  const seen = new Set(), own = files.find((f) => f.name === name)?.text.slice(0, pos) ?? "";
  // # lines stay in: #define makes names. The name at the caret is still being typed, so it is not one
  const all = (text) => text.replace(/\/\/[^\n]*|\/\*[\s\S]*?\*\/|"(?:\\.|[^"\\\n])*"/g, " ").match(/\b[A-Za-z_]\w*/g) || [];
  for (const w of [...all(own.replace(/\w+$/, "")).reverse(), ...files.filter((f) => f.name !== name).flatMap((f) => all(f.text))]) if (!KEYWORDS.includes(w)) seen.add(w);
  return [...seen].slice(0, MAX_WORDS);
}

/** The text for gcc: the code above, then line by line what makes it name each word's type. */
export function question(c, list) {
  // the first line is always wrong: an answer without that message means gcc never came as far as our lines
  const ask = { member: (w) => `__cc_v = (${c.expr})${c.op}${w}; __cc_v = &(${c.expr})${c.op}${w};`, tag: (w) => `sizeof(${c.word} ${w});` }[c.kind] || ((w) => `__cc_v = ${w}; __cc_v = &${w};`);
  return `${c.above}\n${c.body ? "" : "void __cc_f(void) "}{ struct __cc_s { int x; } __cc_v;\n#line 1 "cc-probe"\n__cc_v = 0;\n${list.map(ask).join("\n")}\n}${c.close}`;
}
/** gcc's answer to question(): Map of word -> { type } or { what: "type" }; null when it has none. */
export function answer(c, list, err) {
  const found = new Map(), failed = new Set();
  let ours = false;
  for (const m of err.matchAll(/^cc-probe:(\d+):\d+: error: (.*)$/gm)) {
    if (m[1] === "1") { ours = true; continue; }
    const w = list[m[1] - 2], type = /from type '([^']*)'/.exec(m[2])?.[1];
    if (type === undefined) { if (/^expected expression before/.test(m[2])) found.set(w, { what: "type" }); failed.add(w); }
    else found.set(w, found.has(w) ? { type: target(type) } : { type: pretty(type) });          // the second message is about its address
  }
  if (!ours) return null;
  if (c.kind === "tag") return new Map(list.filter((w) => !failed.has(w)).map((w) => [w, { what: c.word }]));
  return found;
}
const pretty = (type) => type.replace(/ restrict\b/g, "").replace(/ {2,}/g, " ");
// from the type of an address to the type of what is there
const target = (type) => pretty(type.includes("(*") ? type.replace("(*", "(").replace(/ ?\(\)/, " ") : type.replace(/ ?\*$/, "")).trim();

/** What of `text` decides which names the system's headers bring. */
export const headerLines = (text) => (text.match(/^[ \t]*#[ \t]*(include[ \t]*<[^>\n]+>|define[ \t]+_\w+[^\n]*)/gm) || []).join("\n") + "\n";
/** gcc -E -dD of those lines -> the names in them, and the macros with their text. */
export function headerNames(out) {
  const names = new Set(), macros = new Map();
  let builtin = true;
  for (const line of out.split("\n")) {
    const at = /^# \d+ "([^"]*)"/.exec(line);
    if (at) { builtin = at[1].startsWith("<"); continue; }
    if (builtin) continue;
    const def = /^#define ([A-Za-z]\w*)(\([^)]*\))?(.*)$/.exec(line);
    if (def) macros.set(def[1], def[2] ? { what: "macro", type: def[2] } : { what: "macro", type: def[3].trim() });
    else if (line[0] !== "#") for (const w of line.match(/\b[A-Za-z]\w*/g) || []) if (!KEYWORDS.includes(w)) names.add(w);
  }
  return { names: [...names], macros };
}
/** The macros with arguments that the project's files define: gcc does not know their names as expressions. */
export function ownMacros(text) {
  return new Map([...text.matchAll(/^[ \t]*#[ \t]*define[ \t]+([A-Za-z_]\w*)(\([^)\n]*\))/gm)].map((m) => [m[1], { what: "macro", type: m[2] }]));
}

/** The suggestions for what was typed, the best first. groups: Maps of name -> { what, type }, the most wanted first. */
export function choose(prefix, groups) {
  const low = prefix.toLowerCase(), out = new Map();
  groups.forEach((g, rank) => { for (const [name, d] of g) if (!out.has(name) && name.toLowerCase().startsWith(low)) out.set(name, { name, rank, hint: d.type || d.what || "" }); });
  // a word typed to its end comes first, so that Enter leaves it as it is
  const list = [...out.values()].sort((a, b) => (b.name === prefix) - (a.name === prefix) || b.name.startsWith(prefix) - a.name.startsWith(prefix) || a.rank - b.rank || (a.name < b.name ? -1 : 1));
  return list.length === 1 && list[0].name === prefix ? [] : list;
}
export const keywords = new Map(KEYWORDS.map((k) => [k, { what: "keyword" }]));
export const cppKeywords = new Map([...KEYWORDS, ...CPP_KEYWORDS].map((k) => [k, { what: "keyword" }]));
export const directives = new Map(DIRECTIVES.map((k) => [k, {}]));

/** Asks gcc, through check(text, pre) -> { out, err } | null. One object per page: it remembers the answers. */
export class Names {
  #headers = new Map();          // header lines and options -> { names, known }
  #gone = new Set();             // headers that do not exist here (conio.h): an include of one would end gcc's reading
  #last = { key: null, found: null };
  constructor(check) { this.check = check; }

  async #ask(text, pre = false) {
    for (;;) {
      const t = text.replace(/^[ \t]*#[ \t]*include[ \t]*[<"]([^>"\n]+)[>"]/gm, (line, h) => (this.#gone.has(h) ? "" : line));
      const r = await this.check(t, pre), h = /fatal error: (\S+): No such file/.exec(r?.err ?? "")?.[1];
      if (!h || this.#gone.has(h)) return r;
      this.#gone.add(h);
    }
  }
  async #header(text, flags) {
    const lines = headerLines(text), key = flags + "\n" + lines;
    let h = this.#headers.get(key);
    if (h) return h;
    const pre = await this.#ask(lines, true);
    if (!pre) return null;
    const { names, macros } = headerNames(pre.out), c = { kind: "word", above: lines, close: "", body: false };
    const r = await this.#ask(question(c, names)), found = r && answer(c, names, r.err);
    if (!found) return null;
    this.#headers.set(key, h = { names, known: new Map([...macros, ...found]) });
    return h;
  }
  /** -> { found, header } for this place: Maps of name -> { what, type }, or null: gcc could not say.
   *  early(value): called with what is known before the headers are, which take as long again the first time. */
  async at(c, files, name, flags, early) {
    const key = JSON.stringify([c.kind, c.expr, c.op, c.word, c.above, c.close, flags, files.filter((f) => f.name !== name).map((f) => [f.name, f.text])]);
    if (this.#last.key === key) return this.#last.value;
    const own = files.find((f) => f.name === name).text, text = own.slice(0, c.from);
    const first = words(files, name, c.from), ask = async (list) => { const r = await this.#ask(question(c, list)); return r && answer(c, list, r.err); };
    for (const f of files) this.#gone.delete(f.name);          // a file that was missing may be there now
    let found = await ask(first);
    if (found?.size) early?.({ found, header: new Map() });
    const h = c.kind === "tag" ? null : await this.#header(text, flags);
    if (c.kind === "member" && found && !found.size && h) found = await ask(h.names.slice(0, 4 * MAX_WORDS));      // a struct of the system's headers
    if (!found) return null;
    const value = { found, header: h?.known ?? new Map() };
    this.#last = { key, value };
    return value;
  }
}

/** The list on the page. o: { ta, list, box, cpp, file(), files(), isCode(name), flags(), free(), check(...), insert(from, to, text), place(pos) -> { x, y, line, width } }
 *  cpp: the C++ page. There check() knows nothing (it asks the C compiler): the words of the files and of C++ are offered, as in Lite.
 *  free(): gcc may be asked now (nothing is built or run). Returns { key(e), typed(e), close() }: key() and typed() are
 *  called first by the editor's own listeners; key() says whether the key was the list's. */
export function startSuggest(o) {
  const { ta, list } = o, names = new Names((text, pre) => o.check(o.files(), o.file().name, text, o.flags(), pre));
  let c = null, items = [], sel = 0, answer = null, asking = false, again = false, forced = false, inserting = false, turn = 0;
  // words of the file until gcc has said which of them fit, and in Lite
  const plain = () => {
    const name = o.file().name, text = ta.value.slice(0, c.from) + " " + ta.value.slice(ta.selectionStart);      // the word being typed is not one of them
    return new Map(words(o.files().map((f) => (f.name === name ? { name, text } : f)), name, text.length).map((w) => [w, {}]));
  };
  const own = () => new Map(o.files().flatMap((f) => [...ownMacros(f.text)]));
  function groups() {
    if (c.kind === "directive") return [directives];
    if (c.kind === "include") return [new Map(c.quote === "<" ? (o.cpp ? [...CPP_HEADERS, ...HEADERS] : HEADERS).map((h) => [h, {}]) : o.files().filter((f) => /\.(h|hpp)$/i.test(f.name) && f !== o.file()).map((f) => [f.name, {}]))];
    const a = answer?.turn === turn || answer?.kind === c.kind && c.kind === "word" ? answer : null;
    if (c.kind === "member" || c.kind === "tag") return a?.found ? [a.found] : a ? [plain()] : [];
    const found = !a?.found ? plain() : c.types ? new Map([...a.found].filter(([, d]) => d.what === "type")) : a.found;
    return [found, own(), a?.header ?? new Map(), o.cpp ? cppKeywords : keywords];
  }
  function show() {
    const len = c ? c.prefix.length : 0;
    items = c && (forced || len > 1 || c.kind === "member" || c.kind === "tag" || c.kind === "include") ? choose(c.prefix, groups()).slice(0, 60) : [];
    if (!items.length) { hide(); return; }
    const kept = items.findIndex((x) => x.name === list.querySelector("[aria-selected=true] b")?.textContent);
    sel = list.hidden || kept < 0 ? 0 : kept;
    list.replaceChildren(...items.map((x, i) => {
      const row = ta.ownerDocument.createElement("div"), name = ta.ownerDocument.createElement("b"), hint = ta.ownerDocument.createElement("span");
      row.id = "sug-" + i; row.setAttribute("role", "option");
      name.textContent = x.name; hint.textContent = x.hint;
      row.append(name, hint);
      return row;
    }));
    list.hidden = false;
    const at = o.place(c.from), box = o.box, top = at.y + at.line, below = box.scrollTop + box.clientHeight - top, above = at.y - box.scrollTop;
    const up = below < Math.min(list.scrollHeight, 150) && above > below;
    list.style.maxHeight = Math.max(60, Math.min(230, (up ? above : below) - 6)) + "px";
    list.style.maxWidth = Math.min(460, at.width - 16) + "px";
    list.style.left = Math.max(box.scrollLeft, Math.min(at.x, box.scrollLeft + at.width - list.offsetWidth - 8)) + "px";
    list.style.top = (up ? at.y - list.offsetHeight : top) + "px";
    mark();
  }
  function mark() {
    [...list.children].forEach((row, i) => row.setAttribute("aria-selected", i === sel));
    ta.setAttribute("aria-activedescendant", "sug-" + sel);
    const row = list.children[sel];
    if (row.offsetTop < list.scrollTop) list.scrollTop = row.offsetTop;
    else if (row.offsetTop + row.offsetHeight > list.scrollTop + list.clientHeight) list.scrollTop = row.offsetTop + row.offsetHeight - list.clientHeight;
  }
  function hide() { list.hidden = true; items = []; ta.removeAttribute("aria-activedescendant"); }
  function close() { c = null; forced = false; turn++; hide(); }
  async function ask() {
    if (asking) { again = true; return; }
    asking = true;
    do {
      again = false;
      if (!c || c.above === undefined || !o.free()) break;
      const my = c, name = o.file().name, t = turn;
      const take = (r) => {
        if (t !== turn || !c || o.file().name !== name || ta.readOnly) return;
        answer = { kind: my.kind, turn: t, ...r };
        show();
      };
      try { take(await names.at(my, o.files(), name, o.flags(), (r) => { if (my.kind !== "word" || answer?.header) return; take(r); })); } catch (e) { console.warn("suggestions", e); take(null); }
    } while (again && c);
    asking = false;
  }
  // `fresh`: another word, so the list starts anew; the same word goes on with what is known
  function look() {
    const was = c;
    const inWord = /\w/.test(ta.value[ta.selectionStart] || "");          // the list comes by itself only at the end of a word
    if (ta.readOnly || ta.selectionStart !== ta.selectionEnd || inWord && !forced || !o.isCode(o.file().name)) { close(); return; }
    c = context(ta.value, ta.selectionStart);
    if (!c) { close(); return; }
    if (!was || was.from !== c.from || was.kind !== c.kind) { turn++; list.hidden = true; }
    show();
    if (c.prefix || forced || c.kind === "member" || c.kind === "tag") ask();
  }
  function take(i) {
    const { from } = c, name = items[i].name, to = ta.selectionStart + /^\w*/.exec(ta.value.slice(ta.selectionStart))[0].length;
    inserting = true;
    close();
    o.insert(from, to, name);
    inserting = false;
  }
  list.addEventListener("pointerdown", (e) => e.preventDefault());          // the editor keeps the keyboard
  list.addEventListener("click", (e) => { const row = e.target.closest("[role=option]"); if (row) take([...list.children].indexOf(row)); });
  ta.addEventListener("pointerdown", close);
  ta.addEventListener("blur", close);
  return {
    close,
    typed(e) {
      if (inserting) return;
      if (!/^(insertText|insertCompositionText|deleteContentBackward)$/.test(e.inputType || "")) { close(); return; }
      if (e.inputType === "deleteContentBackward" && list.hidden) { close(); return; }
      look();
    },
    key(e) {
      if (e.isComposing) return false;
      if (e.ctrlKey && !e.altKey && !e.metaKey && !e.shiftKey && e.code === "Space") { e.preventDefault(); forced = true; look(); return true; }
      if (/^(ArrowLeft|ArrowRight|Home|End|PageUp|PageDown)$/.test(e.key)) { close(); return false; }
      if (list.hidden) return false;
      if (e.ctrlKey || e.altKey || e.metaKey || e.shiftKey) return false;
      if (e.key === "ArrowDown" || e.key === "ArrowUp") sel = (sel + (e.key === "ArrowDown" ? 1 : items.length - 1)) % items.length;
      else if (e.key === "Escape") { e.preventDefault(); close(); return true; }
      // a word typed to its end is not waiting for anything: Enter is a new line
      else if (e.key === "Enter" && items[sel].name === c.prefix) { close(); return false; }
      else if (e.key === "Enter" || e.key === "Tab") { e.preventDefault(); take(sel); return true; }
      else return false;
      e.preventDefault();
      mark();
      return true;
    },
  };
}
