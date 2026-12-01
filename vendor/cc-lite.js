(function (root) {
'use strict';
// ===== lexer + preprocessor =====
class CompileError extends Error {
  constructor(msg, pos) { super(msg); this.pos = pos || { file: '', line: 0, col: 0 }; }
}

const KEYWORDS = new Set(('auto break case char const continue default do double else enum extern float for goto if int long ' +
  'register return short signed sizeof static struct switch typedef union unsigned void volatile while').split(' '));
const PUNCTS = ['<<=', '>>=', '...', '->', '++', '--', '<<', '>>', '<=', '>=', '==', '!=', '&&', '||', '+=', '-=', '*=', '/=', '%=', '&=', '^=', '|=', '##'];
const ESCAPES = { n: 10, t: 9, r: 13, a: 7, b: 8, f: 12, v: 11, e: 27, '\\': 92, "'": 39, '"': 34, '?': 63 };
const RE_ID = /[A-Za-z_]\w*/y, RE_NUM = /(?:0[xX][0-9a-fA-F]+|(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?)\w*/y;
const utf8 = new TextEncoder();

function lexNumber(t) {
  const s = t.v;
  let m;
  if ((m = /^(?:0[xX]([0-9a-fA-F]+)|(0[0-7]*)|([1-9]\d*))([uUlL]*)$/.exec(s))) {
    const v = m[1] ? parseInt(m[1], 16) : m[2] ? parseInt(m[2], 8) : parseInt(m[3], 10), suf = m[4].toLowerCase();
    if (suf.includes('ll')) throw new CompileError("'long long' is not supported by this debugger", t);
    if (v > 4294967295) throw new CompileError('integer constant is too large (the biggest whole number here is 4294967295)', t);
    const uns = suf.includes('u') || v > 2147483647;
    t.num = v;
    t.nt = suf.includes('l') ? (uns ? 'ulong' : 'long') : uns ? 'uint' : 'int';
  } else if (/^0\d+$/.test(s)) {
    throw new CompileError(`invalid digit in octal constant "${s}" (a number that starts with 0 is octal)`, t);
  } else if ((m = /^((?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?)([fFlL]?)$/.exec(s))) {
    const f = m[2] === 'f' || m[2] === 'F';
    t.num = f ? Math.fround(parseFloat(m[1])) : parseFloat(m[1]);
    t.nt = f ? 'float' : 'double';
  } else throw new CompileError(`invalid number "${s}"`, t);
}

function lex(text, file) {
  const toks = [], n = text.length;
  let i = 0, line = 1, ls = 0, bol = true, ws = true;
  const bad = (msg, p) => { throw new CompileError(msg, p || { file, line, col: i - ls + 1 }); };
  // one character of a string or char literal, escapes resolved; text outside ASCII is stored as UTF-8 bytes
  function chr(out) {
    let c = text[i];
    if (c !== '\\') {
      const cp = text.codePointAt(i);
      i += cp > 0xFFFF ? 2 : 1;
      if (cp < 128) out.push(cp); else out.push(...utf8.encode(String.fromCodePoint(cp)));
      return;
    }
    c = text[++i]; i++;
    if (c === 'x') {
      let h = '';
      while (/[0-9a-fA-F]/.test(text[i] || '')) h += text[i++];
      if (!h) bad('\\x used with no following hex digits');
      out.push(parseInt(h, 16) & 255);
    } else if (c >= '0' && c <= '7') {
      let o = c;
      while (o.length < 3 && text[i] >= '0' && text[i] <= '7') o += text[i++];
      out.push(parseInt(o, 8) & 255);
    } else if (c in ESCAPES) out.push(ESCAPES[c]);
    else bad(`unknown escape sequence '\\${c === undefined ? '' : c}'`);
  }
  function quoted(t, q) {
    const b = [];
    i++;
    while (i < n && text[i] !== q) {
      if (text[i] === '\n') bad(`missing terminating ${q} character`, t);
      chr(b);
    }
    if (i >= n) bad(`missing terminating ${q} character`, t);
    i++;
    return b;
  }
  while (i < n) {
    const c = text[i];
    if (c === '\n') { i++; line++; ls = i; bol = true; ws = true; continue; }
    if (c === ' ' || c === '\t' || c === '\r' || c === '\f' || c === '\v') { i++; ws = true; continue; }
    if (c === '\\' && (text[i + 1] === '\n' || (text[i + 1] === '\r' && text[i + 2] === '\n'))) {   // line continuation
      i += text[i + 1] === '\r' ? 3 : 2; line++; ls = i; ws = true; continue;
    }
    if (c === '/' && text[i + 1] === '/') { while (i < n && text[i] !== '\n') i++; ws = true; continue; }
    if (c === '/' && text[i + 1] === '*') {
      const p = { file, line, col: i - ls + 1 };
      i += 2;
      while (i < n && !(text[i] === '*' && text[i + 1] === '/')) { if (text[i] === '\n') { line++; ls = i + 1; } i++; }
      if (i >= n) bad('unterminated comment', p);
      i += 2; ws = true; continue;
    }
    const t = { k: 'p', v: '', file, line, col: i - ls + 1, len: 0, bol, ws }, start = i;
    bol = false; ws = false;
    RE_ID.lastIndex = RE_NUM.lastIndex = i;
    let m;
    if ((m = RE_ID.exec(text))) { t.v = m[0]; t.k = KEYWORDS.has(t.v) ? 'kw' : 'id'; i += t.v.length; }
    else if ((m = RE_NUM.exec(text))) { t.k = 'num'; t.v = m[0]; i += t.v.length; lexNumber(t); }
    else if (c === '"') { t.bytes = quoted(t, '"'); t.k = 'str'; t.v = text.slice(start + 1, i - 1); }
    else if (c === "'") {
      const b = quoted(t, "'");
      if (!b.length) bad('empty character constant', t);
      t.k = 'chr'; t.num = (b[0] << 24) >> 24; t.v = text.slice(start, i);
    } else {
      const p3 = text.slice(i, i + 3), p2 = p3.slice(0, 2);
      t.v = PUNCTS.includes(p3) ? p3 : PUNCTS.includes(p2) ? p2 : c;
      if (t.v.length === 1 && !'+-*/%&|^~!<>=?:;,.()[]{}#'.includes(c)) bad(`stray '${c}' in program`, t);
      i += t.v.length;
    }
    t.len = i - start;
    toks.push(t);
  }
  toks.push({ k: 'eof', v: '', file, line, col: i - ls + 1, len: 0, bol: true, ws: true });
  return toks;
}

// What the standard headers define as macros. Their functions are built into the runtime (see BUILTINS).
const NULL_DEF = '#define NULL ((void*)0)\n';
const SYS_HEADERS = {
  'stdio.h': NULL_DEF + '#define EOF (-1)\n#define stdin ((void*)1)\n#define stdout ((void*)2)\n#define stderr ((void*)3)\n',
  'stdlib.h': NULL_DEF + '#define RAND_MAX 32767\n#define EXIT_SUCCESS 0\n#define EXIT_FAILURE 1\n',
  'string.h': NULL_DEF, 'stddef.h': NULL_DEF, 'ctype.h': '', 'conio.h': '',
  'time.h': NULL_DEF + '#define CLOCKS_PER_SEC 1000\n',
  'math.h': '#define M_PI 3.14159265358979323846\n#define M_E 2.7182818284590452354\n',
  'stdbool.h': '#define bool int\n#define true 1\n#define false 0\n',
  'limits.h': '#define CHAR_BIT 8\n#define CHAR_MIN (-128)\n#define CHAR_MAX 127\n#define UCHAR_MAX 255\n#define SHRT_MIN (-32768)\n#define SHRT_MAX 32767\n' +
    '#define USHRT_MAX 65535\n#define INT_MIN (-2147483647-1)\n#define INT_MAX 2147483647\n#define UINT_MAX 4294967295u\n' +
    '#define LONG_MIN (-2147483647L-1)\n#define LONG_MAX 2147483647L\n#define ULONG_MAX 4294967295ul\n',
  'float.h': '#define FLT_MAX 3.40282347e38f\n#define DBL_MAX 1.7976931348623157e308\n#define FLT_EPSILON 1.19209290e-7f\n#define DBL_EPSILON 2.2204460492503131e-16\n',
};

// Appends the preprocessed tokens of one file to `out`; `unit` keeps this .c file's macros and the headers it included.
function preprocess(files, name, unit, out = [], depth = 0, text = files.get(name)) {
  const toks = lex(text, name), macros = unit.macros, cond = [];
  const on = () => !cond.length || cond[cond.length - 1].on;
  const isHash = t => t.bol && t.k === 'p' && t.v === '#';
  const needId = (d, hash) => { if (!d[0] || (d[0].k !== 'id' && d[0].k !== 'kw')) throw new CompileError('macro name missing', hash); return d[0].v; };
  const numTok = (v, t) => ({ k: 'num', v: String(v), num: v, nt: 'int', file: t.file, line: t.line, col: t.col, len: t.len });

  function ppEval(d, hash) {   // the condition of #if / #elif
    const r = [];
    for (let k = 0; k < d.length; k++) {
      if (d[k].k === 'id' && d[k].v === 'defined') {
        const par = d[k + 1] && d[k + 1].v === '(', id = d[k + (par ? 2 : 1)];
        if (!id) throw new CompileError("operator 'defined' requires an identifier", hash);
        r.push(numTok(macros.has(id.v) ? 1 : 0, d[k]));
        k += par ? 3 : 1;
      } else r.push(d[k]);
    }
    const e = [];
    expand(r, macros, null, e);
    const z = e.map(x => (x.k === 'id' ? numTok(0, x) : x));
    z.push({ k: 'eof', v: '', file: hash.file, line: hash.line, col: hash.col, len: 0 });
    const p = new Parser(z, null, null), v = p.constVal(p.expr());
    if (v == null || p.tok.k !== 'eof') throw new CompileError('#if needs a constant expression', hash);
    return v !== 0;
  }

  function directive(hash, d) {
    if (!d.length) return;
    const dir = d[0].v, rest = d.slice(1);
    switch (dir) {
      case 'ifdef': case 'ifndef': case 'if': {
        const parent = on();
        const v = parent && (dir === 'if' ? ppEval(rest, hash) : macros.has(needId(rest, hash)) === (dir === 'ifdef'));
        cond.push({ on: v, was: v, parent, dir, hash });
        return;
      }
      case 'elif': case 'else': {
        const c = cond[cond.length - 1];
        if (!c) throw new CompileError(`#${dir} without #if`, hash);
        c.on = c.parent && !c.was && (dir === 'else' || ppEval(rest, hash));
        if (c.on) c.was = true;
        return;
      }
      case 'endif':
        if (!cond.pop()) throw new CompileError('#endif without #if', hash);
        return;
    }
    if (!on()) return;
    switch (dir) {
      case 'include': {
        let inc, sys = false;
        if (rest.length === 1 && rest[0].k === 'str') inc = rest[0].v;
        else if (rest.length >= 3 && rest[0].v === '<' && rest[rest.length - 1].v === '>') { inc = rest.slice(1, -1).map(x => x.v).join(''); sys = true; }
        else throw new CompileError('#include expects "FILENAME" or <FILENAME>', hash);
        if (!sys && files.has(inc)) {
          if (depth > 40) throw new CompileError('#include nested too deeply (does a header include itself?)', hash);
          preprocess(files, inc, unit, out, depth + 1);
        } else if (inc in SYS_HEADERS) {
          unit.headers.add(inc);
          if (SYS_HEADERS[inc]) preprocess(files, '<' + inc + '>', unit, out, depth + 1, SYS_HEADERS[inc]);
        } else throw new CompileError(`${inc}: No such file or directory`, hash);
        return;
      }
      case 'define': {
        const id = needId(rest, hash);
        let params = null, body = rest.slice(1);
        if (body.length && body[0].k === 'p' && body[0].v === '(' && !body[0].ws) {   // NAME( with no space: a macro with parameters
          params = [];
          let k = 1;
          if (body[k] && body[k].v === ')') k++;
          else for (;;) {
            const p = body[k++], sep = body[k++];
            if (!p || p.k !== 'id' || !sep || (sep.v !== ',' && sep.v !== ')')) throw new CompileError('invalid macro parameter list', hash);
            params.push(p.v);
            if (sep.v === ')') break;
          }
          body = body.slice(k);
        }
        if (body.some(b => b.k === 'p' && (b.v === '#' || b.v === '##'))) throw new CompileError("'#' and '##' inside a macro are not supported by this debugger", hash);
        macros.set(id, { params, body });
        return;
      }
      case 'undef': macros.delete(needId(rest, hash)); return;
      case 'pragma': case 'line': return;
      case 'error': throw new CompileError('#error ' + rest.map(x => x.v).join(' '), hash);
      default: throw new CompileError(`invalid preprocessing directive #${dir}`, d[0]);
    }
  }

  let i = 0;
  while (toks[i].k !== 'eof') {
    if (isHash(toks[i])) {
      let j = i + 1;
      while (toks[j].k !== 'eof' && !toks[j].bol) j++;
      const hash = toks[i], d = toks.slice(i + 1, j);
      i = j;
      directive(hash, d);
      continue;
    }
    let j = i;
    while (toks[j].k !== 'eof' && !isHash(toks[j])) j++;
    if (on()) expand(toks.slice(i, j), macros, null, out);
    i = j;
  }
  if (cond.length) throw new CompileError(`unterminated #${cond[cond.length - 1].dir}`, cond[cond.length - 1].hash);
  if (depth === 0) out.push(toks[toks.length - 1]);
  return out;
}

// Macro expansion. Tokens from a macro body take the position of the place the macro is used,
// so errors and breakpoints point at the line the student wrote.
function expand(toks, macros, hide, out) {
  for (let i = 0; i < toks.length; i++) {
    const t = toks[i], m = t.k === 'id' && !(hide && hide.has(t.v)) ? macros.get(t.v) : undefined;
    if (!m) { out.push(t); continue; }
    const here = b => Object.assign({}, b, { file: t.file, line: t.line, col: t.col, len: t.len });
    const inner = new Set(hide).add(t.v);
    if (!m.params) { expand(m.body.map(here), macros, inner, out); continue; }
    const open = toks[i + 1];
    if (!open || open.k !== 'p' || open.v !== '(') { out.push(t); continue; }
    const args = [[]];
    let j = i + 2;
    for (let level = 0; ; j++) {
      const a = toks[j];
      if (!a) throw new CompileError(`unterminated argument list invoking macro "${t.v}"`, t);
      if (a.k === 'p' && a.v === '(') level++;
      else if (a.k === 'p' && a.v === ')') { if (level === 0) break; level--; }
      else if (a.k === 'p' && a.v === ',' && level === 0) { args.push([]); continue; }
      args[args.length - 1].push(a);
    }
    if (m.params.length === 0 && args.length === 1 && !args[0].length) args.length = 0;
    if (args.length !== m.params.length) throw new CompileError(`macro "${t.v}" requires ${m.params.length} arguments, but ${args.length} given`, t);
    const done = args.map(a => { const o = []; expand(a, macros, hide, o); return o; });
    const body = [];
    for (const b of m.body) {
      const pi = b.k === 'id' ? m.params.indexOf(b.v) : -1;
      if (pi >= 0) body.push(...done[pi]); else body.push(here(b));
    }
    expand(body, macros, inner, out);
    i = j;
  }
}

// ===== types and arithmetic (shared by the compiler's constant folding and the runtime) =====
// 32-bit model: int, long and pointers are 4 bytes. `lc` picks how a value is read from / written to memory.
function intType(name, size, signed, rank, lc) { return { k: 'int', name, size, align: size, signed, rank, lc }; }
const TY = {
  void: { k: 'void', name: 'void', size: 1, align: 1, lc: 8 },
  char: intType('char', 1, true, 1, 0), uchar: intType('unsigned char', 1, false, 1, 1),
  short: intType('short', 2, true, 2, 2), ushort: intType('unsigned short', 2, false, 2, 3),
  int: intType('int', 4, true, 3, 4), uint: intType('unsigned int', 4, false, 3, 5),
  long: intType('long', 4, true, 4, 4), ulong: intType('unsigned long', 4, false, 4, 5),
  float: { k: 'flt', name: 'float', size: 4, align: 4, lc: 6 },
  double: { k: 'flt', name: 'double', size: 8, align: 8, lc: 7 },
};
const ptrTo = to => ({ k: 'ptr', to, size: 4, align: 4, lc: 5 });
const arrOf = (of, n) => ({ k: 'arr', of, n, size: n == null ? 0 : of.size * n, align: of.align, lc: 9 });
const constOf = t => (t.const ? t : Object.assign({}, t, { const: true }));

const isInt = t => t.k === 'int', isArith = t => t.k === 'int' || t.k === 'flt', isScalar = t => isArith(t) || t.k === 'ptr';
const isCharType = t => t.k === 'int' && t.size === 1;
// integer promotion, then the "usual arithmetic conversions" for a binary operator
const promote = t => (t.rank < 3 ? TY.int : t.rank === 3 ? (t.signed ? TY.int : TY.uint) : t.signed ? TY.long : TY.ulong);
function commonType(a, b) {
  if (a.k === 'flt' || b.k === 'flt') return (a.k === 'flt' && a.size === 8) || (b.k === 'flt' && b.size === 8) ? TY.double : TY.float;
  const pa = promote(a), pb = promote(b), uns = !pa.signed || !pb.signed;
  return Math.max(pa.rank, pb.rank) === 4 ? (uns ? TY.ulong : TY.long) : uns ? TY.uint : TY.int;
}

function typeName(t) {
  switch (t.k) {
    case 'ptr': return typeName(t.to) + (t.to.k === 'ptr' ? '*' : ' *');
    case 'arr': { let d = '', b = t; while (b.k === 'arr') { d += `[${b.n == null ? '' : b.n}]`; b = b.of; } return typeName(b) + d; }
    case 'func': return typeName(t.ret) + ' ()';
    case 'struct': return (t.const ? 'const ' : '') + 'struct ' + (t.tag || '{...}');
    default: return (t.const ? 'const ' : '') + t.name;
  }
}
function sameType(a, b) {   // const is ignored
  if (a.k !== b.k) return false;
  switch (a.k) {
    case 'int': return a.size === b.size && a.signed === b.signed && a.rank === b.rank;
    case 'flt': return a.size === b.size;
    case 'ptr': return sameType(a.to, b.to);
    case 'arr': return (a.n == null || b.n == null || a.n === b.n) && sameType(a.of, b.of);
    // the same struct read from a header by two .c files gives two objects: compare by name and shape
    case 'struct': return a.fields === b.fields || (a.tag === b.tag && a.size === b.size && a.fields.length === b.fields.length);
    case 'func': return sameType(a.ret, b.ret) && (a.old || b.old ||
      (a.params.length === b.params.length && a.params.every((p, i) => sameType(p.type, b.params[i].type))));
  }
  return true;
}

// memory map (addresses look like a 32-bit MinGW program)
const MEM_LO = 0x400000, RO_START = 0x404000, DATA_START = 0x420000, DATA_END = 0x520000, STACK_TOP = 0x61FF30, MEM_HI = 0x620000;

class CSignal { constructor(sig, msg) { this.sig = sig; this.msg = msg; } }
class CExit { constructor(code) { this.code = code; } }

// wrap a JS number to what the C type can hold
function norm(v, t) {
  switch (t.lc) {
    case 0: return (v << 24) >> 24;
    case 1: return v & 255;
    case 2: return (v << 16) >> 16;
    case 3: return v & 65535;
    case 4: return v | 0;
    case 5: return v >>> 0;
    case 6: return Math.fround(v);
    default: return v;
  }
}
function cvt(v, from, to) {
  if (to.lc <= 5 && from.lc >= 6 && from.lc <= 7) {
    v = Math.trunc(v);
    // what an x86 does with a double that does not fit an int
    if (to.lc !== 5 && !(v >= -2147483648 && v <= 2147483647)) v = -2147483648;
  }
  return norm(v, to);
}
// `t` is the common type of the operands: int / unsigned int (lc 4 / 5) or float / double (lc 6 / 7)
function arith(o, a, b, t) {
  let r;
  if (t.lc >= 6) {
    switch (o) {
      case '+': r = a + b; break;
      case '-': r = a - b; break;
      case '*': r = a * b; break;
      default: r = a / b;
    }
    return t.lc === 6 ? Math.fround(r) : r;
  }
  switch (o) {
    case '+': r = a + b; break;
    case '-': r = a - b; break;
    case '*': r = Math.imul(a, b); break;
    case '/': if (b === 0) throw new CSignal('SIGFPE', 'division by zero'); r = Math.trunc(a / b); break;
    case '%': if (b === 0) throw new CSignal('SIGFPE', 'division by zero'); r = a % b; break;
    case '&': r = a & b; break;
    case '|': r = a | b; break;
    case '^': r = a ^ b; break;
    case '<<': r = a << (b & 31); break;
    default: r = t.lc === 5 ? a >>> (b & 31) : a >> (b & 31);
  }
  return t.lc === 5 ? r >>> 0 : r | 0;
}
function compare(o, a, b) {
  switch (o) {
    case '<': return a < b ? 1 : 0;
    case '>': return a > b ? 1 : 0;
    case '<=': return a <= b ? 1 : 0;
    case '>=': return a >= b ? 1 : 0;
    case '==': return a === b ? 1 : 0;
    default: return a !== b ? 1 : 0;
  }
}

// ===== parser + type checker (one pass; C needs things declared before use) =====
// Besides types, every operation gets a source line `ln`: the line the real debugger shows while that operation runs.
// The rules were read off gdb traces of gcc -O0 programs (tests/steps); 0 means "no step of its own".
const TYPE_KW = new Set(['void', 'char', 'short', 'int', 'long', 'float', 'double', 'signed', 'unsigned', 'const', 'volatile', 'static', 'extern', 'register', 'auto']);
const NO_KW = new Set(['union']);
const BASE_KW = ['void', 'char', 'short', 'int', 'long', 'float', 'double', 'signed', 'unsigned'];
const BINPREC = { '||': 1, '&&': 2, '|': 3, '^': 4, '&': 5, '==': 6, '!=': 6, '<': 7, '>': 7, '<=': 7, '>=': 7, '<<': 8, '>>': 8, '+': 9, '-': 9, '*': 10, '/': 10, '%': 10 };
const ASSIGN_OPS = new Set(['=', '+=', '-=', '*=', '/=', '%=', '<<=', '>>=', '&=', '^=', '|=']);
const MISSING_LIB = new Set(['malloc', 'calloc', 'realloc', 'free', 'fopen', 'fclose', 'fscanf', 'fgetc', 'fputc', 'fputs', 'sscanf', 'strtok', 'qsort']);
const EMPTY = { s: 'block', body: [] };

class Parser {
  constructor(toks, prog, unit) {
    this.toks = toks; this.i = 0; this.prog = prog; this.unit = unit;
    this.scope = unit ? unit.scope : null;
    this.fn = null;          // function being parsed
    this.watch = false;      // parsing a debugger watch: errors are thrown, nothing may change
    this.loops = 0; this.sw = null; this.depth = 0; this.elide = false;
  }

  // ---------- tokens and messages ----------
  get tok() { return this.toks[this.i]; }
  peek(v, t = this.toks[this.i]) { return !!t && (t.k === 'p' || t.k === 'kw') && t.v === v; }
  accept(v) { if (this.peek(v)) { this.i++; return true; } return false; }
  desc(t = this.tok) { return t.k === 'eof' ? 'end of input' : t.k === 'num' ? 'numeric constant' : t.k === 'str' ? 'string constant' : `'${t.v}'`; }
  // gcc reports a missing token at the end of the previous one: that is the line the student has to fix
  expect(v) {
    if (this.accept(v)) return;
    const p = this.toks[this.i - 1] || this.tok;
    throw new CompileError(this.tok.k === 'eof' ? `expected '${v}' at end of input` : `expected '${v}' before ${this.desc()}`,
      { file: p.file, line: p.line, col: p.col + p.len });
  }
  fail(msg, pos) { throw new CompileError(msg, pos || this.tok); }
  err(msg, pos) {
    if (this.watch || !this.prog) throw new CompileError(msg, pos);
    this.prog.diags.push({ sev: 'error', msg, file: pos.file, line: pos.line, col: pos.col });
  }
  warn(msg, pos) { if (!this.watch && this.prog) this.prog.diags.push({ sev: 'warning', msg, file: pos.file, line: pos.line, col: pos.col }); }
  lookup(name) {
    for (let s = this.scope; s; s = s.parent) { const v = s.vars.get(name); if (v) return v; }
    return undefined;
  }

  // ---------- declarations ----------
  unitBody() { while (this.tok.k !== 'eof') this.external(); }

  external() {
    if (this.accept(';')) return;
    let spec = this.spec();
    if (!spec) {
      if (this.tok.k === 'id' && this.peek('(', this.toks[this.i + 1])) {
        this.warn("return type defaults to 'int'", this.tok);
        spec = { type: TY.int, isStatic: false, isExtern: false, pos: this.tok };
      } else this.fail(this.tok.k === 'id' ? `unknown type name '${this.tok.v}'` : `expected a declaration before ${this.desc()}`);
    }
    if (this.accept(';')) return;
    if (spec.isTypedef) return this.typedefs(spec);
    for (let first = true; ; first = false) {
      const d = this.declarator(spec.type);
      if (d.type.k === 'func') {
        if (first && this.peek('{')) return this.funcDef(spec, d);
        this.declFunc(spec, d, false);
      } else this.globalVar(spec, d, this.unit.scope);
      if (!this.accept(',')) break;
    }
    this.expect(';');
  }

  // does a type start here? (a keyword, or a name made with typedef)
  isType(t = this.tok) {
    if (!t) return false;
    if (t.k === 'kw') return TYPE_KW.has(t.v) || NO_KW.has(t.v) || t.v === 'struct' || t.v === 'enum' || t.v === 'typedef';
    const sym = t.k === 'id' ? this.lookup(t.v) : null;
    return !!sym && sym.kind === 'typedef';
  }

  // the type words in front of a declaration: int, const char, struct Pont, a typedef name, ...
  spec() {
    const start = this.tok, n = {};
    let any = false, t = null, isTypedef = false;
    for (; ; this.i++) {
      const tk = this.tok, v = tk.v;
      if (tk.k === 'id') {                                  // a typedef name, unless a type was already given (then it is the variable)
        const sym = !t && !BASE_KW.some(k => n[k]) ? this.lookup(v) : null;
        if (!sym || sym.kind !== 'typedef') break;
        t = sym.type;
      } else if (tk.k !== 'kw') break;
      else if (NO_KW.has(v)) this.fail(`'${v}' is not supported by this debugger`);
      else if (v === 'typedef') isTypedef = true;
      else if (v === 'struct') { this.i++; t = this.structSpec(); this.i--; }
      else if (v === 'enum') { this.i++; t = this.enumSpec(); this.i--; }
      else if (TYPE_KW.has(v)) n[v] = (n[v] || 0) + 1;
      else break;
      any = true;
    }
    if (!any) return null;
    if (n.long > 1) this.fail("'long long' is not supported by this debugger (use long or double)", start);
    if (t) return { type: n.const ? constOf(t) : t, isStatic: !!n.static, isExtern: !!n.extern, isTypedef, pos: start };
    if (n.void) t = TY.void;
    else if (n.float) t = TY.float;
    else if (n.double) t = TY.double;
    else if (n.char) t = n.unsigned ? TY.uchar : TY.char;
    else if (n.short) t = n.unsigned ? TY.ushort : TY.short;
    else if (n.long) t = n.unsigned ? TY.ulong : TY.long;
    else { if (!n.int && !n.signed && !n.unsigned) this.warn("type defaults to 'int'", start); t = n.unsigned ? TY.uint : TY.int; }
    if (n.const) t = constOf(t);
    return { type: t, isStatic: !!n.static, isExtern: !!n.extern, isTypedef, pos: start };
  }

  // after the word `struct`: a name, a { field list }, or both
  structSpec() {
    const pos = this.tok, tag = pos.k === 'id' ? pos.v : null;
    const blank = () => ({ k: 'struct', tag, fields: [], size: 0, align: 1, lc: 9, done: false });
    const tagsOf = sc => sc.tags || (sc.tags = new Map());
    if (tag) this.i++;
    if (!this.accept('{')) {
      if (!tag) this.fail("expected a struct name or '{'");
      for (let s = this.scope; s; s = s.parent) if (s.tags && s.tags.has(tag)) return s.tags.get(tag);
      const st = blank();                                 // named before it is described, as in `struct Elem *next;`
      tagsOf(this.scope).set(tag, st);
      return st;
    }
    let st = tag ? tagsOf(this.scope).get(tag) : null;
    if (st && st.done) { this.err(`redefinition of 'struct ${tag}'`, pos); st = null; }
    if (!st) { st = blank(); if (tag) tagsOf(this.scope).set(tag, st); }
    let off = 0;
    while (!this.peek('}')) {
      const sp = this.spec();
      if (!sp) this.fail(`expected the type of a field before ${this.desc()}`);
      do {
        const d = this.declarator(sp.type), ft = d.type;
        if (this.peek(':')) this.fail('bit-fields are not supported by this debugger');
        if (ft.k === 'func' || ft.k === 'void' || (ft.k === 'struct' && !ft.done) || (ft.k === 'arr' && ft.n == null)) this.fail(`field '${d.name}' has an incomplete type`, d.pos);
        if (st.fields.some(f => f.name === d.name)) this.err(`duplicate member '${d.name}'`, d.pos);
        const al = Math.min(ft.align, 8);
        off = (off + al - 1) & -al;
        st.fields.push({ name: d.name, type: ft, off });
        off += ft.size;
        st.align = Math.max(st.align, al);
      } while (this.accept(','));
      this.expect(';');
    }
    this.expect('}');
    st.size = Math.max((off + st.align - 1) & -st.align, 1);
    st.done = true;
    return st;
  }

  // after the word `enum`: its names become int constants; the type itself is just int
  enumSpec() {
    if (this.tok.k === 'id') this.i++;
    if (!this.accept('{')) return TY.int;
    for (let v = 0; !this.peek('}'); v++) {
      const id = this.tok;
      if (id.k !== 'id') this.fail(`expected a name before ${this.desc()}`);
      this.i++;
      if (this.accept('=')) {
        const c = this.constVal(this.rv(this.ternary()));
        if (c == null) this.fail('the value of an enum name must be a whole-number constant', id);
        v = c | 0;
      }
      if (this.scope.vars.has(id.v)) this.err(`redeclaration of '${id.v}'`, id);
      this.scope.vars.set(id.v, { kind: 'enum', name: id.v, v });
      if (!this.accept(',')) break;
    }
    this.expect('}');
    return TY.int;
  }

  // typedef <type> Name, ...;
  typedefs(spec) {
    do {
      const d = this.declarator(spec.type);
      if (this.scope.vars.has(d.name)) this.err(`redeclaration of '${d.name}'`, d.pos);
      this.scope.vars.set(d.name, { kind: 'typedef', name: d.name, type: d.type });
    } while (this.accept(','));
    this.expect(';');
  }

  // `abstract`: a type without a name, as in a cast or a prototype parameter
  declarator(base, abstract) {
    let t = base;
    while (this.accept('*')) {
      t = ptrTo(t);
      for (; this.peek('const') || this.peek('volatile'); this.i++) if (this.tok.v === 'const') t = constOf(t);
    }
    const pos = this.tok;
    let name = null;
    if (this.tok.k === 'id') { name = this.tok.v; this.i++; }
    else if (this.peek('(') && !abstract) this.fail('function pointers are not supported by this debugger');
    else if (!abstract) this.fail(`expected a name before ${this.desc()}`);
    if (this.accept('(')) {
      const p = this.params();
      return { name, pos, type: { k: 'func', ret: t, params: p.list, variadic: p.variadic, old: p.old, size: 1, align: 1, lc: 8 } };
    }
    const dims = [];
    while (this.accept('[')) {
      if (this.accept(']')) { dims.push(null); continue; }
      const e = this.rv(this.assign()), n = this.constVal(e);
      if (n == null) this.fail('variable-length arrays are not supported by this debugger (the size must be a constant)', e.pos || pos);
      if (e.t.k !== 'int' || n <= 0) this.fail('the size of an array must be a whole number greater than 0', e.pos || pos);
      dims.push(n);
      this.expect(']');
    }
    for (let k = dims.length - 1; k >= 0; k--) {
      if (dims[k] == null && k > 0) this.fail('only the first size of an array may be left empty', pos);
      t = arrOf(t, dims[k]);
    }
    return { name, pos, type: t };
  }

  params() {
    const list = [];
    if (this.accept(')')) return { list, variadic: false, old: true };          // f(): arguments are not checked
    if (this.peek('void') && this.peek(')', this.toks[this.i + 1])) { this.i += 2; return { list, variadic: false, old: false }; }
    let variadic = false;
    do {
      if (this.accept('...')) { variadic = true; break; }
      const spec = this.spec();
      if (!spec) this.fail(this.tok.k === 'id' ? `unknown type name '${this.tok.v}'` : `expected a parameter type before ${this.desc()}`);
      const d = this.declarator(spec.type, true);
      let t = d.type;
      if (t.k === 'arr') t = ptrTo(t.of);            // an array parameter is really a pointer
      if (t.k === 'void') this.fail("a parameter cannot have type 'void'", d.pos);
      list.push({ name: d.name, type: t, pos: d.pos });
    } while (this.accept(','));
    this.expect(')');
    return { list, variadic, old: false };
  }

  typeName() {
    const s = this.spec(), d = this.declarator(s.type, true);
    if (d.name) this.fail(`unexpected '${d.name}' in a type name`, d.pos);
    return d.type;
  }

  declFunc(spec, d, isDef) {
    const name = d.name, file = this.unit.scope;
    if (BUILTINS[name] && !isDef) return null;           // a hand-written prototype of printf and friends
    let sym = file.vars.get(name);
    if (sym && sym.kind !== 'func') { this.err(`'${name}' redeclared as different kind of symbol`, d.pos); return null; }
    if (!sym && !spec.isStatic) sym = this.prog.funcs.get(name);
    if (!sym) {
      sym = { kind: 'func', name, type: d.type, body: null, pos: d.pos, implicit: false };
      if (!spec.isStatic) this.prog.funcs.set(name, sym);
    } else if (sym.implicit) {                           // was called before any declaration, so `int f()` was assumed
      if (d.type.ret.k !== 'int' || d.type.ret.size !== 4) this.err(`conflicting types for '${name}' (it was used before its declaration, so 'int' was assumed)`, d.pos);
      sym.implicit = false; sym.type = d.type;
    } else if (!sameType(sym.type, d.type)) this.err(`conflicting types for '${name}'`, d.pos);
    file.vars.set(name, sym);
    return sym;
  }

  funcDef(spec, d) {
    if (d.type.variadic) this.fail("functions with '...' are not supported by this debugger", d.pos);
    let sym = this.declFunc(spec, d, true);
    if (sym && sym.body) { this.err(`redefinition of '${d.name}'`, d.pos); sym = null; }
    if (!sym) sym = { kind: 'func', name: d.name };       // keep parsing so later errors still show
    Object.assign(sym, { type: d.type, pos: d.pos, unit: this.unit, frame: 0, params: [], body: null, id: this.prog.fns++, merges: [] });
    if (d.name === 'main' && d.type.ret.k !== 'int') this.warn("return type of 'main' is not 'int'", d.pos);
    this.fn = sym;
    const scope = sym.scope = { vars: new Map(), parent: this.unit.scope };
    this.scope = scope;
    for (const p of d.type.params) {
      if (!p.name) { this.err('parameter name omitted', p.pos); continue; }
      sym.params.push(this.local(p.name, p.type, p.pos, 'param'));
    }
    const body = this.block(scope);
    sym.endLine = body.close.line;                        // gdb also stops on the closing brace
    sym.body = body;
    this.finish(sym);
    this.scope = this.unit.scope; this.fn = null;
  }

  // Runs when a whole function is parsed: settles the last line questions and lists the lines that hold code.
  finish(fn) {
    for (const m of fn.merges) {
      // `x = a + b;` with a plain local x is a single machine step on the line of the `=`. If the address of x is taken
      // somewhere (&x), x lives in memory and the + stays a step of its own. `x = f();` is one step on the line of the call.
      if (m.sym.mem) continue;
      if (m.root.op === 'call') m.owner.ln = 0; else this.moveTo(m.root, m.owner.ln);
    }
    fn.merges = null;
    const file = fn.pos.file, lines = this.prog.lines;
    if (!lines.has(file)) lines.set(file, new Set());
    const set = lines.get(file), add = n => { if (n) set.add(n); };
    const expr = n => {
      if (!n) return;
      add(n.ln); add(n.jl);
      expr(n.a); expr(n.b); expr(n.c);
      if (n.args) n.args.forEach(expr);
    };
    const stmt = s => {
      if (!s) return;
      add(s.ln);
      switch (s.s) {
        case 'block': s.body.forEach(stmt); break;
        case 'expr': case 'return': case 'switch': expr(s.e); stmt(s.body); break;
        case 'decl': for (const d of s.inits) { add(d.ln); for (const it of d.items) expr(it.e); } break;
        case 'if': expr(s.c); stmt(s.a); stmt(s.b); break;
        case 'while': case 'do': expr(s.c); stmt(s.body); break;
        case 'for': stmt(s.init); expr(s.c); expr(s.inc); stmt(s.body); break;
      }
    };
    stmt(fn.body);
    add(fn.endLine);
  }

  // a parameter or local variable: it gets a fixed place in the function's stack frame
  local(name, type, pos, kind) {
    const fn = this.fn, al = Math.min(type.align, 8);
    if (this.scope.vars.has(name)) this.err(`redeclaration of '${name}'`, pos);
    fn.frame = (fn.frame + al - 1) & -al;
    const sym = { kind, name, type, off: fn.frame, pos };
    fn.frame += Math.max(type.size, 1);
    this.scope.vars.set(name, sym);
    return sym;
  }

  // a global, or a `static` local (scope is then the block it lives in)
  globalVar(spec, d, scope) {
    const name = d.name, t = d.type, local = scope !== this.unit.scope;
    let items = null;
    if (t.k === 'void') { this.err(`variable '${name}' declared void`, d.pos); return; }
    if (this.accept('=')) { items = []; this.elide = false; this.init(t, 0, items); }
    if (t.k === 'arr' && t.n == null && !spec.isExtern) { this.err(`array size missing in '${name}'`, d.pos); t.n = 1; t.size = t.of.size; }
    let sym = scope.vars.get(name);
    if (sym && (local || sym.kind !== 'global')) { this.err(`redeclaration of '${name}'`, d.pos); sym = null; }
    if (!sym && !local && !spec.isStatic) sym = this.prog.globals.get(name);
    if (!sym) {
      sym = { kind: 'global', name, type: t, addr: 0, inited: false, pos: d.pos, local };
      if (!local && !spec.isStatic) this.prog.globals.set(name, sym);
    } else if (!sameType(sym.type, t)) this.err(`conflicting types for '${name}'`, d.pos);
    else if (sym.type.k === 'arr' && sym.type.n == null) sym.type = t;
    scope.vars.set(name, sym);
    if (spec.isExtern && !items) return;
    if (!sym.addr) sym.addr = this.prog.alloc(sym.type, d.pos);
    if (!items) return;
    if (sym.inited) this.err(`redefinition of '${name}'`, d.pos);
    sym.inited = true;
    for (const it of items) {
      if (it.bytes) { this.prog.dataInit.push({ addr: sym.addr + it.off, bytes: it.bytes }); continue; }
      const v = this.constVal(it.e);
      if (v == null) this.err('initializer element is not constant', it.e.pos || d.pos);
      else this.prog.dataInit.push({ addr: sym.addr + it.off, t: it.t, v });
    }
  }

  // Reads an initializer into `items` ({off, t, e} or {off, bytes}). An array with no size gets it from here.
  init(t, off, items) {
    if (t.k === 'struct' && (this.peek('{') || this.elide)) {       // { field, field, ... }
      const braced = this.accept('{'), elide = this.elide;
      this.elide = true;
      for (let i = 0; i < t.fields.length && !this.peek('}'); ) {
        const f = t.fields[i++];
        this.init(f.type, off + f.off, items);
        if (!braced && i >= t.fields.length) break;
        if (!this.accept(',')) break;
      }
      this.elide = elide;
      if (braced) { if (!this.peek('}')) this.fail('excess elements in struct initializer'); this.expect('}'); }
      return;
    }
    if (t.k !== 'arr') {
      const braced = this.accept('{'), e = this.rv(this.assign());
      if (braced) { this.accept(','); this.expect('}'); }
      items.push({ off, t, e: this.conv(e, t, 'initialization') });
      return;
    }
    if (this.tok.k === 'str' && isCharType(t.of)) {                 // char s[] = "text";
      const pos = this.tok, b = this.strBytes();
      if (t.n == null) { t.n = b.length + 1; t.size = t.n; }
      if (b.length > t.n) this.warn('initializer-string for array of chars is too long', pos);
      items.push({ off, bytes: b.slice(0, t.n) });
      return;
    }
    const braced = this.accept('{'), elide = this.elide;
    if (!braced && !elide) this.fail('an array must be initialized with a list in { }');
    this.elide = true;                                             // inner arrays may leave out their own { }
    let i = 0;
    while (!this.peek('}')) {
      if (t.n != null && i >= t.n) { if (braced) this.fail('excess elements in array initializer'); break; }
      this.init(t.of, off + i * t.of.size, items);
      i++;
      if (!braced && t.n != null && i >= t.n) break;
      if (!this.accept(',')) break;
    }
    this.elide = elide;
    if (braced) this.expect('}');
    if (t.n == null) { t.n = Math.max(i, 1); t.size = t.of.size * t.n; }
  }

  strBytes() {
    let b = [];
    for (; this.tok.k === 'str'; this.i++) b = b.concat(this.tok.bytes);     // "adjacent" "strings" join
    return b;
  }

  // local declaration; returns a statement when something has to run (an initializer), else null
  declaration() {
    const spec = this.spec(), inits = [];
    if (spec.isTypedef) { this.typedefs(spec); return null; }
    if (!this.peek(';')) do {
      const d = this.declarator(spec.type);
      if (d.type.k === 'func') { this.declFunc(spec, d, false); continue; }
      if (spec.isStatic || spec.isExtern) { this.globalVar(spec, d, spec.isExtern ? this.unit.scope : this.scope); continue; }
      let t = d.type, items = null;
      if (t.k === 'void') { this.err(`variable '${d.name}' declared void`, d.pos); t = TY.int; }
      if (this.accept('=')) { items = []; this.elide = false; this.init(t, 0, items); }
      if (t.k === 'arr' && t.n == null) { this.err(`array size missing in '${d.name}'`, d.pos); t.n = 1; t.size = t.of.size; }
      const sym = this.local(d.name, t, d.pos, 'local');
      if (!items) continue;
      const one = { sym, items, zero: !isScalar(t), ln: d.pos.line };     // zero: C fills the rest of an initialized array or struct with 0
      inits.push(one);
      if (isScalar(t)) this.fn.merges.push({ sym, root: items[0].e, owner: one });
    } while (this.accept(','));
    this.expect(';');
    return inits.length ? { s: 'decl', inits } : null;
  }

  // ---------- statements ----------
  block(scope) {
    const outer = this.scope;
    this.expect('{');
    this.scope = scope || { vars: new Map(), parent: outer };
    this.depth++;
    const body = [];
    while (!this.peek('}')) {
      if (this.tok.k === 'eof') this.fail("expected '}' at end of input (a '{' is never closed)");
      const s = this.stmt();
      if (s) body.push(s);
    }
    const close = this.tok;
    this.i++; this.depth--; this.scope = outer;
    return { s: 'block', body, close };
  }

  sub() {   // the body of an if / loop
    if (this.isType()) this.fail('a declaration is not allowed here; put it inside { }');
    return this.stmt() || EMPTY;
  }

  loopBody() { this.loops++; const b = this.sub(); this.loops--; return b; }

  // `while (1) { ...; if (x) break; }`: gcc makes that last break the loop's own exit jump, so gdb never shows its line
  tailBreak(body) {
    const last = body.s === 'block' ? body.body[body.body.length - 1] : body;
    if (!last || last.s !== 'if' || last.b) return;
    const br = last.a.s === 'block' && last.a.body.length === 1 ? last.a.body[0] : last.a;
    if (br.s === 'break') br.ln = 0;
  }

  // every statement remembers the scope it sits in, so the debugger can list the variables visible there
  stmt() {
    const sc = this.scope, s = this.stmt1();
    if (s && !s.sc) s.sc = sc;
    return s;
  }

  stmt1() {
    const t = this.tok;
    if (t.k === 'kw') switch (t.v) {
      case 'if': {
        this.i++; this.expect('(');
        const c = this.cond(t.line);
        this.expect(')');
        const a = this.sub(), b = this.accept('else') ? this.sub() : null;
        return { s: 'if', c, a, b };
      }
      case 'while': {
        this.i++; this.expect('(');
        const c = this.cond(t.line);
        this.expect(')');
        const body = this.loopBody();
        if (c.op === 'num' && c.v) this.tailBreak(body);
        return { s: 'while', c, body, ln: c.op === 'num' ? 0 : t.line };      // ln: the jump to the test when the loop is entered
      }
      case 'do': {
        this.i++;
        const body = this.loopBody(), w = this.tok;
        this.expect('while'); this.expect('(');
        const c = this.cond(w.line);
        this.expect(')'); this.expect(';');
        return { s: 'do', body, c };
      }
      case 'for': {
        this.i++; this.expect('(');
        const outer = this.scope, sc = this.scope = { vars: new Map(), parent: outer };
        let init = null;
        if (this.isType()) init = this.declaration();
        else if (!this.accept(';')) { init = { s: 'expr', e: this.expr() }; this.expect(';'); }
        const c = this.peek(';') ? null : this.cond(t.line);
        this.expect(';');
        const inc = this.peek(')') ? null : this.expr();
        this.expect(')');
        const body = this.loopBody();
        this.scope = outer;
        return { s: 'for', init, c, inc, body, ln: !init && c && c.op !== 'num' ? t.line : 0, sc };
      }
      case 'switch': {
        this.i++; this.expect('(');
        let e = this.expr();
        this.expect(')');
        if (e.t.k !== 'int') { this.err('switch quantity not an integer', t); e = this.zero(t); } else e = this.castTo(e, promote(e.t));
        if (!this.peek('{')) this.fail("this debugger needs a '{' after switch (...)");
        const outer = this.sw;
        this.sw = { vals: new Set(), def: false, depth: this.depth + 1 };
        const body = this.block();
        this.sw = outer;
        return { s: 'switch', e, body, ln: t.line };
      }
      case 'case': case 'default': {
        const sw = this.sw;
        if (!sw) this.fail(`'${t.v}' label not within a switch statement`);
        if (this.depth !== sw.depth) this.fail(`this debugger only allows '${t.v}' directly inside the { } of the switch`);
        this.i++;
        const mark = { s: 'case', v: null };
        if (t.v === 'case') {
          const v = this.constVal(this.rv(this.ternary()));
          if (v == null) this.fail('case label does not reduce to an integer constant', t);
          if (sw.vals.has(v | 0)) this.err('duplicate case value', t);
          sw.vals.add(mark.v = v | 0);
        } else { if (sw.def) this.err('multiple default labels in one switch', t); sw.def = true; }
        this.expect(':');
        return mark;
      }
      case 'return': {
        this.i++;
        let e = this.peek(';') ? null : this.expr();
        const rt = this.fn.type.ret;
        this.expect(';');
        if (e && rt.k === 'void') { this.err("'return' with a value, in function returning void", t); e = null; }
        else if (!e && rt.k !== 'void') this.warn("'return' with no value, in function returning non-void", t);
        else if (e) e = this.conv(e, rt, 'return');
        return { s: 'return', e, ln: (e && this.lineOf(e)) || t.line };      // gdb shows the return on the line of its last operation
      }
      case 'break': case 'continue':
        this.i++;
        this.expect(';');
        if (t.v === 'break' ? !this.loops && !this.sw : !this.loops) this.err(t.v === 'break' ? 'break statement not within loop or switch' : 'continue statement not within a loop', t);
        return { s: t.v, ln: t.line };
      case 'goto': this.fail("'goto' is not supported by this debugger");
      case 'else': this.fail("'else' without a previous 'if'");
    }
    if (this.peek('{')) return this.block();
    if (this.accept(';')) return null;
    if (this.isType()) return this.declaration();
    const e = this.expr();
    this.expect(';');
    return { s: 'expr', e };
  }

  // ---------- expressions ----------
  // "raw" results may still be arrays; rv() turns an array into the pointer to its first element
  expr() { return this.rv(this.exprRaw()); }
  exprRaw() {
    let e = this.assign();
    while (this.peek(',')) {
      const pos = this.tok;
      this.i++;
      const b = this.rv(this.assign());
      e = { op: 'comma', a: this.rv(e), b, t: b.t, pos };
    }
    return e;
  }

  // The condition of an if or loop. gdb shows each test on the line of the `if` (for a later part: of the && or ||
  // in front of it), not on the line where the comparison happens to be written. An && / || used as a value
  // follows the same rule, starting from the line of its own (last) operator.
  cond(line) { const pos = this.tok; return this.jump(this.scalar(this.expr(), pos), line); }
  jump(n, line) {
    if (n.op === 'log') { this.jump(n.a, line); this.jump(n.b, n.pos.line); }
    else if (n.op === 'not') { n.ln = 0; this.jump(n.a, line); }
    else { n.jl = n.op === 'num' ? 0 : line; if (n.op === 'cmp') n.ln = 0; }
    return n;
  }

  assign() {
    const a = this.ternary(), t = this.tok;
    if (t.k !== 'p' || !ASSIGN_OPS.has(t.v)) return a;
    this.i++;
    const b = this.rv(this.assign());
    if (!this.lvalue(a, t, 'assignment')) return this.zero(t);
    this.quiet(a);
    if (t.v === '=') {
      const node = { op: 'assign', a, b: this.conv(b, a.t, 'assignment'), t: a.t, ln: t.line, pos: t };
      if (a.op === 'var' && a.sym.kind !== 'global' && this.fn && this.fn.merges) this.fn.merges.push({ sym: a.sym, root: node.b, owner: node });
      return node;
    }
    const o = t.v.slice(0, -1);
    if (a.t.k === 'ptr' && (o === '+' || o === '-') && isInt(b.t)) return { op: 'assign2', o, a, b: this.castTo(b, TY.int), ptr: a.t.to.size || 1, t: a.t, ln: t.line, pos: t };
    const intOnly = o !== '+' && o !== '-' && o !== '*' && o !== '/';
    if (!isArith(a.t) || !isArith(b.t) || (intOnly && !(isInt(a.t) && isInt(b.t)))) {
      this.err(`invalid operands to binary ${o} (have '${typeName(a.t)}' and '${typeName(b.t)}')`, t);
      return this.zero(t);
    }
    const shift = o === '<<' || o === '>>', ct = shift ? promote(a.t) : commonType(a.t, b.t);
    return { op: 'assign2', o, a, b: this.castTo(b, shift ? promote(b.t) : ct), ct, ptr: 0, t: a.t, ln: t.line, pos: t };
  }

  ternary() {
    const c = this.binary(1);
    if (!this.peek('?')) return c;
    const pos = this.tok;
    this.i++;
    const cc = this.scalar(this.rv(c), pos), a = this.expr(), colon = this.tok;
    this.expect(':');
    const b = this.rv(this.ternary());
    let t;
    if (isArith(a.t) && isArith(b.t)) t = commonType(a.t, b.t);
    else if (a.t.k === 'ptr' || b.t.k === 'ptr') t = a.t.k === 'ptr' ? a.t : b.t;
    else if (a.t.k === 'struct' && b.t.k === 'struct') t = a.t;
    else if (a.t.k === 'void' && b.t.k === 'void') return { op: 'cond', c: cc, a, b, t: TY.void, ln: colon.line, pos };
    else { this.err('type mismatch in conditional expression', pos); return this.zero(pos); }
    return { op: 'cond', c: cc, a: this.conv(a, t, 'conditional expression'), b: this.conv(b, t, 'conditional expression'), t, ln: colon.line, pos };
  }

  binary(min) {
    let a = this.unary();
    for (;;) {
      const t = this.tok, p = t.k === 'p' ? BINPREC[t.v] : undefined;
      if (!p || p < min) return a;
      this.i++;
      const b = this.binary(p + 1);
      a = this.mkBin(t.v, this.rv(a), this.rv(b), t);
    }
  }

  mkBin(o, a, b, pos) {
    const A = a.t, B = b.t;
    switch (o) {
      case '&&': case '||': return this.jump({ op: 'log', o, a: this.scalar(a, pos), b: this.scalar(b, pos), t: TY.int, pos }, pos.line);
      case '==': case '!=': case '<': case '>': case '<=': case '>=':
        if (isArith(A) && isArith(B)) return this.operate('cmp', o, a, b, commonType(A, B), commonType(A, B), TY.int, pos);
        if ((A.k === 'ptr' || isInt(A)) && (B.k === 'ptr' || isInt(B))) {
          const num = A.k === 'ptr' ? b : a;
          if (num.t.k !== 'ptr' && !(num.op === 'num' && num.v === 0)) this.warn('comparison between pointer and integer', pos);
          return { op: 'cmp', o, a: this.castTo(a, TY.uint), b: this.castTo(b, TY.uint), t: TY.int, ln: pos.line, pos };
        }
        break;
      case '+':
        if (A.k === 'ptr' && isInt(B)) return this.padd(a, b, 1, pos);
        if (isInt(A) && B.k === 'ptr') return this.padd(b, a, 1, pos);
        if (isArith(A) && isArith(B)) return this.operate('bin', o, a, b, commonType(A, B), commonType(A, B), null, pos);
        break;
      case '-':
        if (A.k === 'ptr' && isInt(B)) return this.padd(a, b, -1, pos);
        if (A.k === 'ptr' && B.k === 'ptr') return { op: 'pdiff', a, b, scale: A.to.size || 1, t: TY.int, ln: pos.line, pos };
        if (isArith(A) && isArith(B)) return this.operate('bin', o, a, b, commonType(A, B), commonType(A, B), null, pos);
        break;
      case '*': case '/':
        if (isArith(A) && isArith(B)) return this.operate('bin', o, a, b, commonType(A, B), commonType(A, B), null, pos);
        break;
      case '<<': case '>>':
        if (isInt(A) && isInt(B)) return this.operate('bin', o, a, b, promote(A), promote(B), null, pos);
        break;
      default:   // % & | ^
        if (isInt(A) && isInt(B)) return this.operate('bin', o, a, b, commonType(A, B), commonType(A, B), null, pos);
    }
    this.err(`invalid operands to binary ${o} (have '${typeName(A)}' and '${typeName(B)}')`, pos);
    return this.zero(pos);
  }
  // an arithmetic operation or comparison; two constants are worked out right here (gcc does the same, so `2 * 200` is no step)
  operate(op, o, a, b, ta, tb, t, pos) {
    const x = this.castTo(a, ta), y = this.castTo(b, tb);
    if (x.op === 'num' && y.op === 'num' && !x.lv && !y.lv) {
      try { return { op: 'num', v: op === 'cmp' ? compare(o, x.v, y.v) : arith(o, x.v, y.v, ta), t: t || ta, pos }; }
      catch (e) { if (!(e instanceof CSignal)) throw e; }           // 1 / 0: left to crash when it runs
    }
    return op === 'cmp' ? { op, o, a: x, b: y, t, ln: pos.line, pos } : { op, o, a: x, b: y, ct: ta, t: ta, ln: pos.line, pos };
  }
  padd(p, i, sign, pos) { return { op: 'padd', a: p, b: this.castTo(i, TY.int), scale: sign * (p.t.to.size || 1), t: p.t, ln: pos.line, pos }; }

  unary() {
    const t = this.tok;
    if (t.k === 'p') switch (t.v) {
      case '(':
        if (this.isType(this.toks[this.i + 1])) {             // a cast
          this.i++;
          const ty = this.typeName();
          this.expect(')');
          return this.mkCast(this.rv(this.unary()), ty, t);
        }
        break;
      case '-': case '+': case '~': case '!': this.i++; return this.mkUn(t.v, this.rv(this.unary()), t);
      case '*': this.i++; return this.mkDeref(this.rv(this.unary()), t, t.line);
      case '&': {
        this.i++;
        const a = this.unary();
        if (a.op === 'num' && a.lv) return a;                 // a broken expression that was reported already
        if (!a.lv) { this.err("lvalue required as unary '&' operand", t); return this.zero(t); }
        this.quiet(a);
        if (a.op === 'var') a.sym.mem = true;                 // from now on this variable is known to live in memory
        return { op: 'addr', a, t: ptrTo(a.t), pos: t };
      }
      case '++': case '--': this.i++; return this.mkInc(t.v, true, this.unary(), t);
    }
    if (this.peek('sizeof')) {
      this.i++;
      let ty;
      if (this.peek('(') && this.isType(this.toks[this.i + 1])) { this.i++; ty = this.typeName(); this.expect(')'); }
      else ty = this.unary().t;
      return { op: 'num', v: ty.size, t: TY.uint, pos: t };
    }
    return this.postfix();
  }

  postfix() {
    let e = this.primary();
    for (;;) {
      const t = this.tok;
      if (t.k !== 'p') return e;
      if (t.v === '[') {
        this.i++;
        const idx = this.expr(), base = this.rv(e);
        this.expect(']');
        if (base.t.k === 'ptr' && isInt(idx.t)) e = this.mkDeref(this.padd(base, idx, 1, t), t, 0);
        else if (isInt(base.t) && idx.t.k === 'ptr') e = this.mkDeref(this.padd(idx, base, 1, t), t, 0);
        else { this.err('subscripted value is neither array nor pointer', t); e = this.zero(t); }
      } else if (t.v === '++' || t.v === '--') { this.i++; e = this.mkInc(t.v, false, e, t); }
      else if (t.v === '.' || t.v === '->') {
        this.i++;
        const id = this.tok;
        if (id.k !== 'id') this.fail(`expected a field name before ${this.desc()}`);
        this.i++;
        let base = e;
        if (t.v === '->') {
          const p = this.rv(e);
          if (p.t.k !== 'ptr' || p.t.to.k !== 'struct') { this.err(`'->' needs a pointer to a struct on its left (have '${typeName(p.t)}')`, t); e = this.zero(t); continue; }
          base = { op: 'deref', a: p, t: p.t.to, lv: true, ln: 0, pos: t };
        } else if (base.t.k !== 'struct') { this.err(`'.' needs a struct on its left (have '${typeName(base.t)}')`, t); e = this.zero(t); continue; }
        const st = base.t, f = st.fields.find(x => x.name === id.v);
        if (!f) { this.err(st.done ? `'${typeName(st)}' has no member named '${id.v}'` : `'${typeName(st)}' is used before its fields are described`, id); e = this.zero(t); continue; }
        e = { op: 'member', a: base, off: f.off, t: st.const ? constOf(f.type) : f.type, lv: !!base.lv, ln: t.line, pos: t };
      }
      else if (t.v === '(') this.fail('called object is not a function');
      else return e;
    }
  }

  primary() {
    const t = this.tok;
    switch (t.k) {
      case 'num': this.i++; return { op: 'num', v: t.num, t: TY[t.nt], pos: t };
      case 'chr': this.i++; return { op: 'num', v: t.num, t: TY.int, pos: t };
      case 'str': {
        if (this.watch || !this.prog) this.fail(this.watch ? 'text in quotes cannot be used in a watch' : 'text in quotes is not allowed here');
        const b = this.strBytes();
        return { op: 'str', addr: this.prog.allocStr(b, t), t: arrOf(TY.char, b.length + 1), lv: true, pos: t };
      }
      case 'id':
        this.i++;
        return this.peek('(') ? this.call(t) : this.ident(t);
      case 'p':
        if (t.v === '(') { this.i++; const e = this.exprRaw(); this.expect(')'); return e; }
    }
    return this.fail(`expected expression before ${this.desc()}`);
  }

  ident(t) {
    const sym = this.lookup(t.v);
    if (sym && sym.kind === 'enum') return { op: 'num', v: sym.v, t: TY.int, pos: t };
    if (sym && sym.kind !== 'func' && sym.kind !== 'typedef') { sym.used = true; return { op: 'var', sym, t: sym.type, lv: true, pos: t }; }
    if (this.watch) this.fail(`No symbol "${t.v}" in current context.`);
    if (sym && sym.kind === 'typedef') this.err(`'${t.v}' is a type, it cannot be used as a value`, t);
    else if (sym) this.err(`the function '${t.v}' is used like a variable (to call it, add (...))`, t);
    else {
      this.err(this.fn ? `'${t.v}' undeclared (first use in this function)` : `'${t.v}' undeclared here (not in a function)`, t);
      if (this.fn) this.local(t.v, TY.int, t, 'local');       // report each unknown name once, like gcc
    }
    return this.zero(t);
  }

  call(t) {
    this.i++;                                                 // (
    const args = [];
    if (!this.accept(')')) {
      do args.push(this.rv(this.assign())); while (this.accept(','));
      this.expect(')');
    }
    if (this.watch) this.fail('function calls cannot be used in a watch');
    for (const a of args) if (a.t.k === 'void') this.err('invalid use of void expression', a.pos || t);
    let sym = this.lookup(t.v), node;
    if (sym && sym.kind !== 'func') { this.err(`called object '${t.v}' is not a function`, t); return this.zero(t); }
    if (!sym && BUILTINS[t.v]) node = this.builtinCall(t, BUILTINS[t.v], args);
    else {
      if (!sym) {
        this.warn(`implicit declaration of function '${t.v}'`, t);
        sym = this.prog.funcs.get(t.v);
        if (!sym) { sym = { kind: 'func', name: t.v, type: { k: 'func', ret: TY.int, params: [], old: true }, body: null, pos: t, implicit: true }; this.prog.funcs.set(t.v, sym); }
        this.unit.scope.vars.set(t.v, sym);
      }
      const ft = sym.type, dyn = !!(ft.old || sym.implicit);
      this.prog.calls.push({ sym, pos: t, n: args.length, dyn });
      if (!dyn && args.length !== ft.params.length) this.err(`too ${args.length < ft.params.length ? 'few' : 'many'} arguments to function '${t.v}'`, t);
      // without a prototype the arguments are converted when the call runs
      const conv = args.map((a, i) => (dyn ? this.promoteArg(a) : i < ft.params.length ? this.conv(a, ft.params[i].type, `passing argument ${i + 1} of '${t.v}'`) : a));
      node = { op: 'call', fn: sym, args: conv, dyn, t: ft.ret, ln: t.line, pos: t };
      if (ft.ret.k === 'struct') { if (!this.fn) this.fail('a function cannot be called here', t); node.tmp = this.temp(ft.ret); }
    }
    for (const a of node.args) this.moveTo(a, t.line);        // gcc counts the arguments as code of the line of the call
    return node;
  }

  builtinCall(t, b, args) {
    if (b.h && !this.unit.headers.has(b.h) && !this.unit.warned.has(t.v)) {
      this.unit.warned.add(t.v);
      this.warn(`implicit declaration of function '${t.v}' (add #include <${b.h}>)`, t);
    }
    if (args.length < b.params.length) this.err(`too few arguments to function '${t.v}'`, t);
    else if (args.length > b.params.length && !b.variadic) this.err(`too many arguments to function '${t.v}'`, t);
    const conv = args.map((a, i) => (i < b.params.length ? this.conv(a, b.params[i], `passing argument ${i + 1} of '${t.v}'`) : this.promoteArg(a)));
    return { op: 'call', lib: b, args: conv, t: b.ret, ln: t.line, pos: t };
  }

  // ---------- typing helpers ----------
  zero(pos) { return { op: 'num', v: 0, t: TY.int, pos, lv: true }; }      // stands in for a broken expression (lv: no follow-up errors)
  rv(n) { return n.t.k === 'arr' ? { op: 'decay', a: n, t: ptrTo(n.t.of), pos: n.pos } : n; }
  // what `...` arguments are promoted to: float -> double, char / short -> int
  promoteArg(a) { return a.t.k === 'flt' ? this.castTo(a, TY.double) : a.t.k === 'int' ? this.castTo(a, promote(a.t)) : a; }

  // the line the last operation of an expression runs on (0: it has none, e.g. a plain variable)
  lineOf(n) {
    return n.ln || (n.op === 'log' ? n.pos.line : n.op === 'deref' && n.a.op === 'padd' ? n.a.ln : n.op === 'cast' ? this.lineOf(n.a) : 0);
  }
  // makes the last operation of an expression count as code of `line` (call arguments, merged assignments)
  moveTo(n, line) {
    if (n.op === 'cond') return;                                                  // a ?: is a jump, it keeps its own line
    for (;;) {
      const own = n.ln;
      if (own) n.ln = line;
      if (n.op === 'member') n = n.a;                                             // a.b.c is one load
      else { if (n.op === 'deref' && !own && n.a.op === 'padd' && n.a.ln) n.a.ln = line; return; }   // t[i]
    }
  }
  // The place being stored to (t[i] = ..., &t[i], s.x = ...): where gcc needs no code to find it, it is no step of its own.
  quiet(n) {
    for (;;) {
      if (n.op === 'member') { n.ln = 0; n = n.a; continue; }
      if (n.op !== 'deref' || n.a.op !== 'padd') return;
      const p = n.a, i = p.b;
      if (p.a.op !== 'decay') {              // through a pointer: its address is real code, on its own line (except p[0])
        if (i.op === 'num' && i.v === 0) p.ln = 0;
        return;
      }
      p.ln = 0;                              // an array element: finding it is part of the store (its index may still be code)
      n = p.a.a;
    }
  }
  // a hidden local: the place a struct returned by a function is copied to
  temp(type) {
    const fn = this.fn, al = Math.min(type.align, 8), off = (fn.frame + al - 1) & -al;
    fn.frame = off + type.size;
    return off;
  }

  scalar(e, pos) {
    if (e.t.k === 'flt') return { op: 'cmp', o: '!=', a: e, b: { op: 'num', v: 0, t: e.t }, t: TY.int, pos };   // so that NaN counts as true
    if (e.t.k === 'int' || e.t.k === 'ptr') return e;
    this.err(`a value of type '${typeName(e.t)}' cannot be used as a condition`, pos || e.pos);
    return this.zero(pos);
  }

  // conversion without any message
  castTo(a, t) {
    if (a.t.k === t.k && a.t.lc === t.lc && t.k !== 'ptr') return a;
    if (a.op === 'num') return { op: 'num', v: cvt(a.v, a.t, t), t, pos: a.pos };
    return { op: 'cast', a, t, pos: a.pos };
  }

  // conversion as in an assignment, with gcc's complaints
  conv(a, t, ctx) {
    const s = a.t, pos = a.pos || this.tok;
    if (isArith(t) && isArith(s)) return this.castTo(a, t);
    if (t.k === 'struct' && s.k === 'struct' && sameType(t, s)) return a;      // a whole struct is copied
    if (t.k === 'ptr' && s.k === 'ptr') {
      if (t.to.k !== 'void' && s.to.k !== 'void' && !sameType(t.to, s.to)) this.warn(`${ctx} from incompatible pointer type ('${typeName(s)}' where '${typeName(t)}' is expected)`, pos);
      return this.castTo(a, t);
    }
    if (t.k === 'ptr' && isInt(s)) {
      if (!(a.op === 'num' && a.v === 0)) this.warn(`${ctx} makes pointer from integer without a cast`, pos);
      return this.castTo(a, t);
    }
    if (isInt(t) && s.k === 'ptr') { this.warn(`${ctx} makes integer from pointer without a cast`, pos); return this.castTo(a, t); }
    this.err(`incompatible types in ${ctx}: '${typeName(s)}' where '${typeName(t)}' is expected`, pos);
    return a;
  }

  mkCast(a, t, pos) {
    const s = a.t;
    if (t.k === 'void') return { op: 'cast', a, t, pos };
    if (!isScalar(s) || !isScalar(t) || (s.k === 'flt' && t.k === 'ptr') || (s.k === 'ptr' && t.k === 'flt')) {
      this.err(`cannot cast '${typeName(s)}' to '${typeName(t)}'`, pos);
      return a;
    }
    const n = this.castTo(a, t);
    if (n !== a && n.op === 'cast' && isArith(s) && isArith(t)) n.ln = pos.line;      // a written (double)x is a step of its own
    return n;
  }

  mkUn(o, a, pos) {
    if (o === '!') {
      const x = this.scalar(a, pos);
      return x.op === 'num' && !x.lv ? { op: 'num', v: x.v ? 0 : 1, t: TY.int, pos } : { op: 'not', a: x, t: TY.int, ln: pos.line, pos };
    }
    if (o === '~') {
      if (!isInt(a.t)) { this.err("wrong type argument to bit-complement '~'", pos); return this.zero(pos); }
      const t = promote(a.t);
      return { op: 'bnot', a: this.castTo(a, t), t, ln: pos.line, pos };
    }
    if (!isArith(a.t)) { this.err(`wrong type argument to unary ${o === '-' ? 'minus' : 'plus'}`, pos); return this.zero(pos); }
    const t = a.t.k === 'flt' ? a.t : promote(a.t), x = this.castTo(a, t);
    if (o === '+') return x;
    return x.op === 'num' ? { op: 'num', v: norm(-x.v, t), t, pos } : { op: 'neg', a: x, t, ln: pos.line, pos };
  }

  // ln: the line of a written `*`; an index t[i] passes 0 because its address arithmetic already carries the line
  mkDeref(a, pos, ln) {
    if (a.t.k !== 'ptr') { this.err(`invalid type argument of unary '*' (have '${typeName(a.t)}')`, pos); return this.zero(pos); }
    if (a.t.to.k === 'void') { this.err("dereferencing a 'void *' pointer", pos); return this.zero(pos); }
    return { op: 'deref', a, t: a.t.to, lv: true, ln, pos };
  }

  mkInc(o, prefix, a, pos) {
    const what = o === '++' ? 'increment' : 'decrement';
    if (!this.lvalue(a, pos, what)) return this.zero(pos);
    if (!isScalar(a.t)) { this.err(`wrong type argument to ${what}`, pos); return this.zero(pos); }
    this.quiet(a);
    return { op: 'inc', d: o === '++' ? 1 : -1, prefix, a, scale: a.t.k === 'ptr' ? a.t.to.size || 1 : 1, t: a.t, ln: pos.line, pos };
  }

  // may `a` be assigned to?
  lvalue(a, pos, what) {
    if (this.watch) this.fail('a watch cannot change a variable');
    if (!a.lv || a.op === 'str') { this.err(what === 'assignment' ? 'lvalue required as left operand of assignment' : `lvalue required as ${what} operand`, pos); return false; }
    if (a.op === 'num') return false;                        // a broken expression that was reported already
    if (a.t.k === 'arr') { this.err(`${what} to expression with array type (an array cannot be changed as a whole)`, pos); return false; }
    if (a.t.const) this.err(a.op === 'var' ? `${what} of read-only variable '${a.sym.name}'` : `${what} of read-only location`, pos);
    return true;
  }

  // value of a constant expression, or null when it is not constant
  constVal(n) {
    try { return this.cv(n); }
    catch (e) {
      if (!(e instanceof CSignal)) throw e;
      this.err('division by zero in a constant expression', n.pos || this.tok);
      return 0;
    }
  }
  cv(n) {
    let a, b;
    switch (n.op) {
      case 'num': return n.lv ? null : n.v;
      case 'cast': a = this.cv(n.a); return a == null ? null : cvt(a, n.a.t, n.t);
      case 'neg': a = this.cv(n.a); return a == null ? null : norm(-a, n.t);
      case 'bnot': a = this.cv(n.a); return a == null ? null : norm(~a, n.t);
      case 'not': a = this.cv(n.a); return a == null ? null : a ? 0 : 1;
      case 'bin': a = this.cv(n.a); b = this.cv(n.b); return a == null || b == null ? null : arith(n.o, a, b, n.ct);
      case 'cmp': a = this.cv(n.a); b = this.cv(n.b); return a == null || b == null ? null : compare(n.o, a, b);
      case 'padd': a = this.cv(n.a); b = this.cv(n.b); return a == null || b == null ? null : (a + b * n.scale) >>> 0;
      case 'log':
        a = this.cv(n.a);
        if (a == null) return null;
        if (n.o === '&&' ? !a : !!a) return a ? 1 : 0;
        b = this.cv(n.b);
        return b == null ? null : b ? 1 : 0;
      case 'cond': a = this.cv(n.c); return a == null ? null : this.cv(a ? n.a : n.b);
      case 'decay': case 'addr': {                           // addresses of globals and string literals are known at compile time
        const x = n.a;
        if (x.op === 'str') return x.addr;
        if (x.op === 'var' && x.sym.kind === 'global' && x.sym.addr) return x.sym.addr;
        if (x.op === 'deref') return this.cv(x.a);
      }
    }
    return null;
  }
}

// Compiles a project: every .c file on its own, then "links" them by name. Returns the program plus gcc-style messages.
function compile(files) {
  const texts = new Map(files.map(f => [f.name, f.text.replace(/^﻿/, '')]));
  const prog = {
    diags: [], funcs: new Map(), globals: new Map(), calls: [], roInit: [], dataInit: [],
    lines: new Map(),        // file -> the lines that hold code (where a breakpoint can sit)
    fns: 0, roPtr: RO_START, dataPtr: DATA_START, main: null, ok: false,
    alloc(t, pos) {
      const al = Math.min(t.align, 8), a = (this.dataPtr + al - 1) & -al;
      if (a + t.size > DATA_END) throw new CompileError('the global variables do not fit in memory (the limit is 1 MB)', pos);
      this.dataPtr = a + Math.max(t.size, 1);
      return a;
    },
    allocStr(bytes, pos) {
      const a = this.roPtr;
      if (a + bytes.length + 1 > DATA_START) throw new CompileError('too much text in quotes for this debugger', pos);
      this.roInit.push({ addr: a, bytes: bytes.concat(0) });
      this.roPtr += bytes.length + 1;
      return a;
    },
  };
  const error = (msg, pos) => prog.diags.push({ sev: 'error', msg, file: pos.file, line: pos.line, col: pos.col || 1 });
  const sources = files.filter(f => /\.c$/i.test(f.name));
  let broken = false;
  for (const f of sources) {
    const unit = { file: f.name, scope: { vars: new Map(), parent: null }, headers: new Set(), macros: new Map(), warned: new Set() };
    try { new Parser(preprocess(texts, f.name, unit), prog, unit).unitBody(); }
    catch (e) {
      if (!(e instanceof CompileError)) throw e;
      broken = true;
      error(e.message, { file: e.pos.file || f.name, line: e.pos.line, col: e.pos.col });
    }
  }
  if (!sources.length) error('the project has no .c file', { file: files.length ? files[0].name : '', line: 1 });
  else if (!broken) {     // link (after a syntax error half the program is missing, so these would only be noise)
    const seen = new Set();
    for (const c of prog.calls) {
      const f = c.sym;
      if (!f.body) {
        if (seen.has(f)) continue;
        seen.add(f);
        error(MISSING_LIB.has(f.name) ? `'${f.name}' is not available in this debugger` : `undefined reference to '${f.name}'`, c.pos);
      } else if (c.dyn && c.n !== f.params.length) error(`too ${c.n < f.params.length ? 'few' : 'many'} arguments to function '${f.name}'`, c.pos);
    }
    for (const g of prog.globals.values()) if (!g.addr && g.used) error(`undefined reference to '${g.name}'`, g.pos);
    const main = prog.funcs.get('main');
    if (!main || !main.body) error("undefined reference to 'main' (every program needs an int main(void) function)", { file: sources[0].name, line: 1 });
    else if (main.params.length !== 0 && main.params.length !== 2) error("'main' takes either no parameters or (int argc, char *argv[])", main.pos);
    prog.main = main;
  }
  prog.ok = !prog.diags.some(d => d.sev === 'error');
  return prog;
}

// ===== runtime: memory, interpreter, C library, debugger =====
const isSpace = c => c === 32 || (c >= 9 && c <= 13);
const ascii = s => Array.from(s, ch => ch.charCodeAt(0));
const latin1 = bytes => { let s = ''; for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]); return s; };
const scratch = new Float64Array(1), scratchInt = new Int32Array(scratch.buffer);

// ---------- printf ----------
function fixedStr(a, prec) {
  if (a >= 1e21) { const s = BigInt(a).toString(); return prec ? s + '.' + '0'.repeat(prec) : s; }   // toFixed switches to 1e21 notation
  return a.toFixed(Math.min(prec, 100));
}
function expStr(a, prec) {
  const [m, e] = a.toExponential(Math.min(prec, 100)).split('e'), n = parseInt(e, 10);
  return m + 'e' + (n < 0 ? '-' : '+') + String(Math.abs(n)).padStart(2, '0');
}
// magnitude of a floating point number for %f %e %g (the caller adds the sign)
function floatStr(v, conv, prec, alt) {
  const lc = conv.toLowerCase(), a = Math.abs(v);
  let s;
  if (v !== v) s = 'nan';
  else if (a === Infinity) s = 'inf';
  else {
    if (prec < 0) prec = 6;
    if (lc === 'f') s = fixedStr(a, prec);
    else if (lc === 'e') s = expStr(a, prec);
    else {
      if (prec === 0) prec = 1;
      const x = a === 0 ? 0 : parseInt(a.toExponential(prec - 1).split('e')[1], 10);
      if (x < -4 || x >= prec) { s = expStr(a, prec - 1); if (!alt) s = s.replace(/\.?0*e/, 'e'); }
      else { s = fixedStr(a, prec - 1 - x); if (!alt && s.includes('.')) s = s.replace(/\.?0+$/, ''); }
    }
  }
  return conv === lc ? s : s.toUpperCase();
}
// A double read as %d, or an int read as %f, shows what a real program would print: raw bits, not a conversion.
function intArg(v, node) {
  if (node && node.t.k === 'flt') { scratch[0] = v; return scratchInt[0]; }
  return v === undefined ? 0 : v;
}
function floatArg(v, node) {
  if (node && node.t.k !== 'flt') { scratchInt[0] = v; scratchInt[1] = 0; return scratch[0]; }
  return v === undefined ? 0 : v;
}
function format(rt, fmt, vals, nodes, ai) {
  const out = [];
  for (let i = 0; i < fmt.length; i++) {
    let c = fmt[i];
    if (c !== 37) { out.push(c); continue; }
    const start = i;
    c = fmt[++i];
    if (c === 37) { out.push(37); continue; }
    let left = false, zero = false, plus = false, space = false, alt = false, width = 0, prec = -1, len = '';
    for (; ; c = fmt[++i]) {
      if (c === 45) left = true; else if (c === 48) zero = true; else if (c === 43) plus = true; else if (c === 32) space = true; else if (c === 35) alt = true; else break;
    }
    if (c === 42) { width = vals[ai++] | 0; if (width < 0) { left = true; width = -width; } c = fmt[++i]; }
    else for (; c >= 48 && c <= 57; c = fmt[++i]) width = width * 10 + c - 48;
    if (c === 46) {
      prec = 0; c = fmt[++i];
      if (c === 42) { prec = vals[ai++] | 0; c = fmt[++i]; }
      else for (; c >= 48 && c <= 57; c = fmt[++i]) prec = prec * 10 + c - 48;
    }
    for (; c === 104 || c === 108 || c === 76 || c === 122; c = fmt[++i]) len += String.fromCharCode(c);
    if (c === undefined) { for (let k = start; k < fmt.length; k++) out.push(fmt[k]); break; }
    const conv = String.fromCharCode(c), node = nodes[ai];
    let sign = '', body, numeric = true;
    switch (conv) {
      case 'd': case 'i': {
        let v = intArg(vals[ai++], node) | 0;
        if (len === 'h') v = (v << 16) >> 16; else if (len === 'hh') v = (v << 24) >> 24;
        let s = String(Math.abs(v));
        if (prec >= 0) { zero = false; s = prec === 0 && v === 0 ? '' : s.padStart(prec, '0'); }
        sign = v < 0 ? '-' : plus ? '+' : space ? ' ' : '';
        body = ascii(s);
        break;
      }
      case 'u': case 'x': case 'X': case 'o': {
        let v = intArg(vals[ai++], node) >>> 0;
        if (len === 'h') v &= 0xFFFF; else if (len === 'hh') v &= 0xFF;
        let s = v.toString(conv === 'u' ? 10 : conv === 'o' ? 8 : 16);
        if (conv === 'X') s = s.toUpperCase();
        if (prec >= 0) { zero = false; s = prec === 0 && v === 0 ? '' : s.padStart(prec, '0'); }
        if (alt && v !== 0) sign = conv === 'x' ? '0x' : conv === 'X' ? '0X' : conv === 'o' ? '0' : '';
        body = ascii(s);
        break;
      }
      case 'c': body = [intArg(vals[ai++], node) & 255]; numeric = false; break;
      case 's': {
        const p = vals[ai++] >>> 0;
        body = p ? rt.cstr(p) : ascii('(null)');
        if (prec >= 0) body = body.slice(0, prec);
        numeric = false;
        break;
      }
      case 'f': case 'F': case 'e': case 'E': case 'g': case 'G': {
        const v = floatArg(vals[ai++], node);
        sign = v < 0 || Object.is(v, -0) ? '-' : plus ? '+' : space ? ' ' : '';
        body = ascii(floatStr(v, conv, prec, alt));
        if (!isFinite(v)) zero = false;
        break;
      }
      case 'p': body = ascii((vals[ai++] >>> 0).toString(16).toUpperCase().padStart(8, '0')); break;
      default:                                             // not a conversion we know: print it as it stands
        for (let k = start; k <= i; k++) out.push(fmt[k]);
        continue;
    }
    const pad = Math.max(0, width - sign.length - body.length);
    if (!left && !(zero && numeric)) for (let k = 0; k < pad; k++) out.push(32);
    for (let k = 0; k < sign.length; k++) out.push(sign.charCodeAt(k));
    if (!left && zero && numeric) for (let k = 0; k < pad; k++) out.push(48);
    for (let k = 0; k < body.length; k++) out.push(body[k]);
    if (left) for (let k = 0; k < pad; k++) out.push(32);
  }
  return out;
}

// ---------- the C library ----------
const BUILTINS = {};
const PVOID = ptrTo(TY.void), PCHAR = ptrTo(TY.char);
const SIG = { i: TY.int, u: TY.uint, d: TY.double, p: PVOID, s: PCHAR, v: TY.void };
// sig is "return:params", one letter per type (see SIG); a trailing "." means printf-style extra arguments
function lib(h, name, sig, fn, gen) {
  const [ret, ps] = sig.split(':');
  BUILTINS[name] = { h, name, ret: SIG[ret], params: Array.from(ps.replace('.', ''), c => SIG[c]), variadic: ps.endsWith('.'), fn, gen: !!gen };
}
function cmpBytes(x, y, n) {
  for (let i = 0; i < n; i++) {
    const p = x[i] || 0, q = y[i] || 0;
    if (p !== q) return p < q ? -1 : 1;
    if (!p) break;
  }
  return 0;
}
lib('stdio.h', 'printf', 'i:s.', (rt, a, n) => { const o = format(rt, rt.cstr(a[0]), a, n.args, 1); rt.write(o); rt.junk(); return o.length; });
lib('stdio.h', 'fprintf', 'i:ps.', (rt, a, n) => { const o = format(rt, rt.cstr(a[1]), a, n.args, 2); rt.write(o); rt.junk(); return o.length; });
lib('stdio.h', 'sprintf', 'i:ss.', (rt, a, n) => { const o = format(rt, rt.cstr(a[1]), a, n.args, 2); rt.poke(a[0], o.concat(0)); return o.length; });
lib('stdio.h', 'puts', 'i:s', (rt, a) => { rt.write(rt.cstr(a[0])); rt.out.push(10); rt.junk(); return 0; });
lib('stdio.h', 'putchar', 'i:i', (rt, a) => { rt.out.push(a[0] & 255); return a[0] & 255; });
lib('stdio.h', 'fflush', 'i:p', () => 0);
lib('stdio.h', 'scanf', 'i:s.', function* (rt, a) { const r = yield* rt.scan(rt.cstr(a[0]), a, 1); rt.junk(); return r; }, true);
lib('stdio.h', 'getchar', 'i:', function* (rt) { const c = yield* rt.peekc(); if (c >= 0) rt.inPos++; return c; }, true);
lib('stdio.h', 'gets', 's:s', function* (rt, a) { return yield* rt.readLine(a[0], Infinity, false); }, true);
lib('stdio.h', 'fgets', 's:sip', function* (rt, a) { return yield* rt.readLine(a[0], a[1], true); }, true);
lib('conio.h', 'getch', 'i:', BUILTINS.getchar.fn, true);      // needs Enter here; a real getch does not
lib('conio.h', 'getche', 'i:', BUILTINS.getchar.fn, true);

lib('stdlib.h', 'abs', 'i:i', (rt, a) => Math.abs(a[0]) | 0);
lib('stdlib.h', 'labs', 'i:i', (rt, a) => Math.abs(a[0]) | 0);
// the generator of the Microsoft C runtime, so srand(n) gives the numbers a school PC gives
lib('stdlib.h', 'rand', 'i:', rt => { rt.seed = (Math.imul(rt.seed, 214013) + 2531011) | 0; return (rt.seed >>> 16) & 0x7FFF; });
lib('stdlib.h', 'srand', 'v:u', (rt, a) => { rt.seed = a[0] | 0; return 0; });
lib('stdlib.h', 'exit', 'v:i', (rt, a) => { throw new CExit(a[0] | 0); });
lib('stdlib.h', 'atoi', 'i:s', (rt, a) => parseInt(latin1(rt.cstr(a[0])), 10) | 0);
lib('stdlib.h', 'atof', 'd:s', (rt, a) => parseFloat(latin1(rt.cstr(a[0]))) || 0);
lib('stdlib.h', 'system', 'i:s', function* (rt, a) {
  const cmd = latin1(rt.cstr(a[0])).trim().toLowerCase();
  if (cmd === 'cls') { rt.flush(); rt.onClear(); }
  else if (cmd === 'pause') {
    rt.write(ascii('Press Enter to continue . . . '));
    for (;;) { const c = yield* rt.peekc(); if (c < 0) break; rt.inPos++; if (c === 10) break; }
  }
  return 0;
}, true);
lib('time.h', 'time', 'i:p', (rt, a) => { const t = (Date.now() / 1000) | 0; if (a[0]) rt.store(a[0], TY.int, t); return t; });
lib('time.h', 'clock', 'i:', rt => Date.now() - rt.t0);

for (const f of ['sqrt', 'sin', 'cos', 'tan', 'asin', 'acos', 'atan', 'exp', 'log', 'log10', 'log2', 'floor', 'ceil', 'trunc', 'cbrt', 'sinh', 'cosh', 'tanh']) lib('math.h', f, 'd:d', (rt, a) => Math[f](a[0]));
for (const f of ['pow', 'atan2', 'hypot']) lib('math.h', f, 'd:dd', (rt, a) => Math[f](a[0], a[1]));
lib('math.h', 'fabs', 'd:d', (rt, a) => Math.abs(a[0]));
lib('math.h', 'fmod', 'd:dd', (rt, a) => a[0] % a[1]);
lib('math.h', 'round', 'd:d', (rt, a) => (a[0] < 0 ? -Math.round(-a[0]) : Math.round(a[0])));   // C rounds halves away from zero

lib('string.h', 'strlen', 'u:s', (rt, a) => rt.cstr(a[0]).length);
lib('string.h', 'strcpy', 's:ss', (rt, a) => { rt.poke(a[0], rt.cstr(a[1]).concat(0)); return a[0]; });
lib('string.h', 'strncpy', 's:ssu', (rt, a) => { const s = rt.cstr(a[1]), b = []; for (let i = 0; i < a[2]; i++) b.push(i < s.length ? s[i] : 0); rt.poke(a[0], b); return a[0]; });
lib('string.h', 'strcat', 's:ss', (rt, a) => { rt.poke(a[0] + rt.cstr(a[0]).length, rt.cstr(a[1]).concat(0)); return a[0]; });
lib('string.h', 'strcmp', 'i:ss', (rt, a) => cmpBytes(rt.cstr(a[0]), rt.cstr(a[1]), Infinity));
lib('string.h', 'strncmp', 'i:ssu', (rt, a) => cmpBytes(rt.cstr(a[0]), rt.cstr(a[1]), a[2]));
lib('string.h', 'strchr', 's:si', (rt, a) => { const i = rt.cstr(a[0]).concat(0).indexOf(a[1] & 255); return i < 0 ? 0 : a[0] + i; });
lib('string.h', 'strstr', 's:ss', (rt, a) => { const i = latin1(rt.cstr(a[0])).indexOf(latin1(rt.cstr(a[1]))); return i < 0 ? 0 : a[0] + i; });
lib('string.h', 'memset', 'p:piu', (rt, a) => { rt.poke(a[0], new Array(a[2]).fill(a[1] & 255)); return a[0]; });
lib('string.h', 'memcpy', 'p:ppu', (rt, a) => { const i = rt.idx(a[1], a[2], false); rt.poke(a[0], Array.from(rt.u8.subarray(i, i + a[2]))); return a[0]; });

const isAlpha = c => (c | 32) >= 97 && (c | 32) <= 122, isDigit = c => c >= 48 && c <= 57;
const CTYPE = {
  isalpha: isAlpha, isdigit: isDigit, isalnum: c => isAlpha(c) || isDigit(c), isspace: isSpace,
  isupper: c => c >= 65 && c <= 90, islower: c => c >= 97 && c <= 122, ispunct: c => c > 32 && c < 127 && !isAlpha(c) && !isDigit(c),
};
for (const f of Object.keys(CTYPE)) lib('ctype.h', f, 'i:i', (rt, a) => (CTYPE[f](a[0]) ? 1 : 0));
lib('ctype.h', 'toupper', 'i:i', (rt, a) => (a[0] >= 97 && a[0] <= 122 ? a[0] - 32 : a[0]));
lib('ctype.h', 'tolower', 'i:i', (rt, a) => (a[0] >= 65 && a[0] <= 90 ? a[0] + 32 : a[0]));


// ---------- one run of a compiled program ----------
// which right sides of an assignment split into "parts first, last operation later": 2 operands, 1 operand, or 3 = a call
const PARTS = { bin: 2, cmp: 2, padd: 2, pdiff: 2, deref: 1, cast: 1, not: 1, neg: 1, bnot: 1, member: 1, call: 3 };
class Session {
  // opts: onOutput(text), onClear(), stdin (a string: all of the input, then end-of-file; leave out for typed input)
  constructor(prog, opts = {}) {
    if (!prog.ok) throw new Error('this program did not compile');
    this.prog = prog;
    this.onOut = opts.onOutput || (() => {});
    this.onClear = opts.onClear || (() => {});
    this.buf = new ArrayBuffer(MEM_HI - MEM_LO);
    this.dv = new DataView(this.buf);
    this.u8 = new Uint8Array(this.buf);
    this.gs = 20030;
    this.sp = STACK_TOP; this.fp = 0;
    this.frames = []; this.cur = null;      // call stack; cur is its top
    this.junk(DATA_END, MEM_HI);            // locals start out as garbage, as in real C (and the same garbage every run)
    for (const r of prog.roInit) this.u8.set(r.bytes, r.addr - MEM_LO);
    for (const r of prog.dataInit) { if (r.bytes) this.u8.set(r.bytes, r.addr - MEM_LO); else this.store(r.addr, r.t, r.v); }
    this.out = []; this.dec = new TextDecoder();
    this.inBuf = opts.stdin == null ? [] : Array.from(utf8.encode(opts.stdin));
    this.inPos = 0; this.eof = opts.stdin != null;
    this.state = 'ready';                   // ready | running | paused | input | exited | error
    this.event = ''; this.debug = false; this.mode = 'run';
    this.from = 0;                          // call depth where the last Next line / Step out was pressed
    this.bpLines = new Map();               // file -> lines with a breakpoint
    this.first = new Map();                 // (function, line) -> the first piece of code seen running on that line
    this.muted = false; this.reason = ''; this.tick = 0; this.deadline = 0;
    this.seed = 1; this.ret = 0; this.exitCode = 0; this.signal = null; this.t0 = Date.now();
    this.gens = []; this.returned = null;
  }

  // ----- driving -----
  // mode: 'run' (no debugger), 'continue' (stop at breakpoints), 'step' (stop on the first line of main)
  start(mode) {
    this.debug = mode !== 'run';
    this.mode = mode;
    this.returned = null;
    this.gens = [this.main()];
    this.state = 'running';
    return this.pump();
  }
  // from a pause: 'continue' | 'next' (Next line) | 'step' (Step into) | 'out' (Step out)
  resume(mode) {
    if (this.state !== 'paused') return this.result();
    this.mode = mode;
    this.from = this.frames.length;
    this.returned = null;               // {fn, value}: the last function that finished since the user pressed a key
    this.state = 'running';
    return this.pump();
  }
  // Runs for at most `ms`, then reports where things stand. state 'running' means: call pump() again.
  pump(ms = 25) {
    if (this.state === 'running') {
      this.deadline = Date.now() + ms;
      try {
        // Each C function call runs as its own generator on this.gens, not nested inside its caller,
        // so C recursion can go as deep as the emulated stack allows instead of dying on the JS stack.
        let g = this.gens[this.gens.length - 1], send;
        for (;;) {
          const r = g.next(send);
          send = undefined;
          if (r.done) {
            this.gens.pop();
            if (!this.gens.length) { this.state = 'exited'; this.exitCode = r.value; break; }
            g = this.gens[this.gens.length - 1];
            send = r.value;                                          // the callee's return value goes back to the caller
          } else if (r.value) this.gens.push(g = r.value);           // a call: run the callee
          else { this.state = this.event; break; }                   // a debugger stop, input wanted, or time is up
        }
      } catch (e) {
        if (e instanceof CExit) { this.state = 'exited'; this.exitCode = e.code; }
        else if (e instanceof CSignal) { this.state = 'error'; this.signal = e; }
        else if (e instanceof RangeError) { this.state = 'error'; this.signal = new CSignal('SIGSEGV', 'stack overflow (an expression is nested too deeply for this debugger)'); }
        else throw e;
      }
      this.flush();
    }
    return this.result();
  }
  result() {
    const r = { state: this.state }, fr = this.cur;
    if (this.state === 'exited') r.code = this.exitCode;
    if (this.state === 'paused' || this.state === 'error') {
      if (fr) { r.file = fr.fn.pos.file; r.line = fr.line || fr.fn.pos.line; r.fn = fr.fn.name; }
      if (this.state === 'paused') { r.reason = this.reason; if (this.returned) r.returned = this.returned; }
      else { r.signal = this.signal.sig; r.msg = this.signal.msg; }
    }
    return r;
  }
  provideInput(text) {
    for (const b of utf8.encode(text)) this.inBuf.push(b);
    if (this.state === 'input') this.state = 'running';
  }
  endInput() { this.eof = true; if (this.state === 'input') this.state = 'running'; }
  // list: [{file, line}]. Returns the same list with the line each breakpoint really sits on (0: nowhere).
  setBreakpoints(list) {
    this.bpLines = new Map();
    const bound = list.map(b => {
      const code = this.prog.lines.get(b.file);
      let line = 0;
      if (code && code.has(b.line)) line = b.line;
      else if (code) for (const l of code) if (l > b.line && (!line || l < line)) line = l;     // no code there: gdb takes the next line that has some
      if (line) {
        if (!this.bpLines.has(b.file)) this.bpLines.set(b.file, new Set());
        this.bpLines.get(b.file).add(line);
      }
      return { file: b.file, line: b.line, at: line };
    });
    for (const fr of this.frames) fr.bps = this.bpLines.get(fr.fn.pos.file) || null;
    return bound;
  }

  // Called just before code that belongs to source line `line` runs; true means the debugger stops here.
  // `site` is the piece of code that asks. Like gdb, a breakpoint sits on the first code of its line only,
  // which is why a breakpoint on a `for` line is hit once and not again at every i++.
  at(line, site) {
    const fr = this.cur;
    if (!this.debug || this.muted) { if (!this.muted) fr.line = line; return false; }
    const key = fr.fn.id * 65536 + line;
    let first = this.first.get(key);
    if (first === undefined) this.first.set(key, first = site);
    if (first === site && fr.bps !== null && fr.bps.has(line)) { fr.line = line; this.reason = 'breakpoint'; this.event = 'paused'; return true; }
    if (line === fr.line) return false;
    fr.line = line;
    if (this.mode === 'step' || (this.mode === 'next' && this.frames.length <= this.from)) { this.reason = 'step'; this.event = 'paused'; return true; }
    return false;
  }
  // true when the time slice is used up (checked in loops and calls, so an endless program cannot freeze the page)
  slice() {
    if ((++this.tick & 63) !== 0 || Date.now() <= this.deadline) return false;
    this.event = 'running';
    return true;
  }

  // ----- memory -----
  idx(addr, size, write) {
    if (addr < (write ? DATA_START : RO_START) || addr + size > MEM_HI) {
      const hex = '0x' + (addr >>> 0).toString(16);
      throw new CSignal('SIGSEGV', addr === 0 ? 'a NULL pointer was used' : write && addr >= RO_START && addr < DATA_START
        ? `write to read-only memory at ${hex} (text in quotes cannot be changed)` : `invalid memory address ${hex}`);
    }
    return addr - MEM_LO;
  }
  load(addr, t) {
    const i = this.idx(addr, t.size, false), dv = this.dv;
    switch (t.lc) {
      case 0: return dv.getInt8(i);
      case 1: return dv.getUint8(i);
      case 2: return dv.getInt16(i, true);
      case 3: return dv.getUint16(i, true);
      case 4: return dv.getInt32(i, true);
      case 5: return dv.getUint32(i, true);
      case 6: return dv.getFloat32(i, true);
      case 7: return dv.getFloat64(i, true);
      default: return addr;                // a struct: its "value" is where it lives; store() below copies it
    }
  }
  store(addr, t, v) {
    const i = this.idx(addr, t.size, true), dv = this.dv;
    switch (t.lc) {
      case 0: case 1: dv.setInt8(i, v); break;
      case 2: case 3: dv.setInt16(i, v, true); break;
      case 4: case 5: dv.setInt32(i, v, true); break;
      case 6: dv.setFloat32(i, v, true); break;
      case 7: dv.setFloat64(i, v, true); break;
      default: { const from = this.idx(v, t.size, false); this.u8.copyWithin(i, from, from + t.size); }
    }
  }
  poke(addr, bytes) { this.u8.set(bytes, this.idx(addr >>> 0, bytes.length, true)); }
  cstr(addr) {
    const b = [];
    for (let a = addr >>> 0; ; a++) { const c = this.u8[this.idx(a, 1, false)]; if (!c) return b; b.push(c); }
  }
  // What a real printf or scanf leaves below the stack pointer. It makes a not-yet-set local look like garbage.
  junk(lo = this.sp - 1024, hi = this.sp - 16) {
    for (let a = Math.max(lo & ~3, DATA_END); a < hi; a += 4) {
      const s = this.gs = (Math.imul(this.gs, 1103515245) + 12345) >>> 0, r = s >>> 28;
      this.dv.setUint32(a - MEM_LO, r < 9 ? 0 : r < 11 ? (s >>> 12) & 0xFF : r < 13 ? 0x61FD00 + ((s >>> 8) & 0x1FC) : r < 15 ? (s >>> 6) & 0xFFFFFF : 0x7FFC, true);
    }
  }

  // ----- output and input -----
  write(bytes) { for (let i = 0; i < bytes.length; i++) this.out.push(bytes[i]); }
  flush() {
    if (!this.out.length) return;
    const s = this.dec.decode(new Uint8Array(this.out), { stream: true });
    this.out.length = 0;
    if (s) this.onOut(s);
  }
  // next input byte without consuming it; waits for the user when the buffer is empty; -1 at end of input
  *peekc() {
    while (this.inPos >= this.inBuf.length) {
      if (this.eof) return -1;
      this.event = 'input';
      yield;
    }
    return this.inBuf[this.inPos];
  }
  *skipSpace() {
    for (;;) { const c = yield* this.peekc(); if (c < 0 || !isSpace(c)) return; this.inPos++; }
  }
  *take(max, ok) {
    const b = [];
    while (b.length < max) { const c = yield* this.peekc(); if (c < 0 || !ok(c, b)) break; b.push(c); this.inPos++; }
    return b;
  }
  *readLine(addr, max, keepNewline) {
    const b = [];
    while (b.length < max - 1) {
      const c = yield* this.peekc();
      if (c < 0) { if (!b.length) return 0; break; }
      this.inPos++;
      if (c === 10) { if (keepNewline) b.push(10); break; }
      b.push(c);
    }
    b.push(0);
    this.poke(addr, b);
    return addr;
  }
  *scan(fmt, args, ai) {
    let count = 0;
    for (let i = 0; i < fmt.length; i++) {
      let c = fmt[i];
      if (isSpace(c)) { yield* this.skipSpace(); continue; }
      if (c !== 37) {
        const x = yield* this.peekc();
        if (x !== c) return x < 0 && !count ? -1 : count;
        this.inPos++;
        continue;
      }
      c = fmt[++i];
      let skip = false, width = 0, len = '';
      if (c === 42) { skip = true; c = fmt[++i]; }
      for (; c >= 48 && c <= 57; c = fmt[++i]) width = width * 10 + c - 48;
      for (; c === 104 || c === 108 || c === 76; c = fmt[++i]) len += String.fromCharCode(c);
      const conv = String.fromCharCode(c), max = width || Infinity;
      if (conv !== 'c' && conv !== '[') yield* this.skipSpace();
      if ((yield* this.peekc()) < 0) return count || -1;
      let b;
      switch (conv) {
        case 'd': case 'i': case 'u': case 'x': case 'X': case 'o': {
          const hex = conv === 'x' || conv === 'X';
          b = yield* this.take(max, (ch, got) => (got.length === 0 && (ch === 43 || ch === 45)) || isDigit(ch) || (hex && /[a-fA-FxX]/.test(String.fromCharCode(ch))));
          const v = parseInt(latin1(b), hex ? 16 : conv === 'o' ? 8 : 10);
          if (v !== v) return count;
          if (!skip) { this.store(args[ai++] >>> 0, len === 'h' ? TY.short : len === 'hh' ? TY.char : TY.int, v); count++; }
          break;
        }
        case 'f': case 'e': case 'g': case 'E': case 'G': {
          b = yield* this.take(max, (ch, got) => /^[+-]?(?:\d+\.?\d*|\.\d*)?$|^[+-]?(?:\d+\.?\d*|\.\d+)[eE][+-]?\d*$/.test(latin1(got) + String.fromCharCode(ch)));
          const v = parseFloat(latin1(b));
          if (v !== v) return count;
          if (!skip) { this.store(args[ai++] >>> 0, len ? TY.double : TY.float, v); count++; }   // %lf is a double, %f a float
          break;
        }
        case 'c':
          b = yield* this.take(width || 1, () => true);
          if (!skip) { this.poke(args[ai++], b); count++; }
          break;
        case 's':
          b = yield* this.take(max, ch => !isSpace(ch));
          if (!skip) { this.poke(args[ai++], b.concat(0)); count++; }
          break;
        case '[': {
          const set = new Set();
          let neg = false;
          i++;
          if (fmt[i] === 94) { neg = true; i++; }
          if (fmt[i] === 93) { set.add(93); i++; }
          for (; i < fmt.length && fmt[i] !== 93; i++) {
            if (fmt[i + 1] === 45 && i + 2 < fmt.length && fmt[i + 2] !== 93) { for (let x = fmt[i]; x <= fmt[i + 2]; x++) set.add(x); i += 2; }
            else set.add(fmt[i]);
          }
          b = yield* this.take(max, ch => set.has(ch) !== neg);
          if (!b.length) return count;
          if (!skip) { this.poke(args[ai++], b.concat(0)); count++; }
          break;
        }
        case '%':
          if (this.inBuf[this.inPos] !== 37) return count;
          this.inPos++;
          break;
        default: return count;
      }
    }
    return count;
  }

  // ----- interpreter -----
  *main() {
    const m = this.prog.main, args = [];
    if (m.params.length === 2) {           // int main(int argc, char *argv[])
      const name = this.prog.dataPtr + 16;
      this.poke(name, ascii('program').concat(0));
      this.store(name + 8, PCHAR, name);
      this.store(name + 12, PCHAR, 0);
      args.push(1, name + 8);
    }
    const r = yield* this.call(m, args);
    return m.type.ret.k === 'void' ? 0 : r | 0;
  }

  *call(fn, args) {
    const base = (this.sp - fn.frame - 16) & ~15, sp = this.sp, fp = this.fp, ps = fn.params;
    if (base < DATA_END + 4096) throw new CSignal('SIGSEGV', 'stack overflow (the recursion never ends, or a local array is too big)');
    for (let i = 0; i < ps.length; i++) this.store(base + ps[i].off, ps[i].type, i < args.length ? args[i] : 0);
    this.sp = this.fp = base;
    const fr = this.cur = { fn, base, scope: fn.scope, line: 0, bps: this.debug ? this.bpLines.get(fn.pos.file) || null : null };
    this.frames.push(fr);
    if (this.slice()) yield;
    const c = yield* this.block(fn.body), rv = c === 3 ? this.ret : 0;
    fr.scope = fn.scope;
    if (this.at(fn.endLine, fn)) yield;                     // the closing brace
    const rt = fn.type.ret;
    if (this.debug) this.returned = rt.k === 'void' || rt.k === 'struct' ? null : { fn: fn.name, value: this.show(rv, rt) };
    this.frames.pop();
    this.cur = this.frames[this.frames.length - 1] || null;
    this.sp = sp; this.fp = fp;
    if (this.mode === 'out' && this.cur && this.frames.length < this.from) { this.reason = 'step'; this.event = 'paused'; yield; }   // Step out ends here
    return rv;
  }

  // statements return 0 (went on normally), 1 (break), 2 (continue) or 3 (return; the value is in this.ret)
  *block(b) {
    const body = b.body;
    for (let i = 0; i < body.length; i++) { const c = yield* this.exec(body[i]); if (c) return c; }
    return 0;
  }
  *exec(s) {
    if (s.sc) this.cur.scope = s.sc;
    switch (s.s) {
      case 'expr': yield* this.ev(s.e); return 0;
      case 'decl':
        for (const d of s.inits) {
          const base = this.fp + d.sym.off;
          if (d.zero) {                                    // an array: its list is stored on the line of the declaration
            if (this.at(d.ln, d)) yield;
            this.u8.fill(0, base - MEM_LO, base - MEM_LO + d.sym.type.size);
          }
          for (const it of d.items) {
            if (it.bytes) { this.u8.set(it.bytes, base + it.off - MEM_LO); continue; }
            const v = yield* this.ev(it.e);
            if (d.ln && !d.zero && this.at(d.ln, d)) yield;
            this.store(base + it.off, it.t, v);
          }
        }
        return 0;
      case 'block': return yield* this.block(s);
      case 'if':
        if (yield* this.test(s.c)) return yield* this.exec(s.a);
        return s.b ? yield* this.exec(s.b) : 0;
      case 'while':
        if (s.ln && this.at(s.ln, s)) yield;                // the jump down to the test
        for (;;) {
          if (this.slice()) yield;
          if (!(yield* this.test(s.c))) return 0;
          const c = yield* this.exec(s.body);
          if (c === 1) return 0;
          if (c === 3) return 3;
        }
      case 'do':
        for (;;) {
          if (this.slice()) yield;
          const c = yield* this.exec(s.body);
          if (c === 1) return 0;
          if (c === 3) return 3;
          if (!(yield* this.test(s.c))) return 0;
        }
      case 'for':
        if (s.init) yield* this.exec(s.init);
        else if (s.ln && this.at(s.ln, s)) yield;
        for (;;) {
          if (this.slice()) yield;
          if (s.c && !(yield* this.test(s.c))) return 0;
          const c = yield* this.exec(s.body);
          if (c === 1) return 0;
          if (c === 3) return 3;
          if (s.inc) yield* this.ev(s.inc);
        }
      case 'switch': {
        const v = (yield* this.ev(s.e)) | 0, body = s.body.body;
        if (this.at(s.ln, s)) yield;
        let k = -1;
        for (let i = 0; i < body.length; i++) {
          if (body[i].s !== 'case') continue;
          if (body[i].v === v) { k = i; break; }
          if (body[i].v === null) k = i;
        }
        for (let i = k < 0 ? body.length : k; i < body.length; i++) {
          const c = yield* this.exec(body[i]);
          if (c === 1) return 0;
          if (c) return c;
        }
        return 0;
      }
      case 'return': {
        const v = s.e ? yield* this.ev(s.e) : 0;
        if (this.at(s.ln, s)) yield;
        this.ret = v;
        return 3;
      }
      case 'break': if (s.ln && this.at(s.ln, s)) yield; return 1;
      case 'continue': if (this.at(s.ln, s)) yield; return 2;
      case 'case': return 0;
    }
    throw new Error('internal error: statement ' + s.s);
  }

  // a condition: && and || stop early, each test counts as code of the line the parser gave it (jl)
  *test(n) {
    switch (n.op) {
      case 'log': {
        const a = yield* this.test(n.a);
        if (n.o === '&&' ? !a : a) return a;
        return yield* this.test(n.b);
      }
      case 'not': return (yield* this.test(n.a)) ? 0 : 1;
      case 'cmp': {
        const a = yield* this.ev(n.a), b = yield* this.ev(n.b);
        if (n.jl && this.at(n.jl, n)) yield;
        return compare(n.o, a, b);
      }
    }
    const v = yield* this.ev(n);
    if (n.jl && n.jl !== n.ln && this.at(n.jl, n)) yield;         // (when n itself just ran on that line, this is the same step)
    return v ? 1 : 0;
  }

  // value of an expression
  *ev(n) {
    switch (n.op) {
      case 'num': return n.v;
      case 'var': return this.load(n.sym.kind === 'global' ? n.sym.addr : this.fp + n.sym.off, n.t);
      case 'decay': case 'addr': return yield* this.lv(n.a);
      case 'bin': case 'cmp': case 'padd': case 'pdiff': {
        const a = yield* this.ev(n.a), b = yield* this.ev(n.b);
        if (n.ln && this.at(n.ln, n)) yield;
        return this.calc(n, a, b);
      }
      case 'deref': case 'cast': case 'not': case 'neg': case 'bnot': {
        const a = yield* this.ev(n.a);
        if (n.ln && this.at(n.ln, n)) yield;
        return this.calc(n, a);
      }
      case 'member': {
        const addr = yield* this.lv(n);
        if (n.ln && this.at(n.ln, n)) yield;
        return this.load(addr, n.t);
      }
      case 'log': return yield* this.test(n);
      case 'cond': {
        const c = yield* this.ev(n.c);
        if (n.ln && this.at(n.ln, n)) yield;
        return c ? yield* this.ev(n.a) : yield* this.ev(n.b);
      }
      case 'comma': yield* this.ev(n.a); return yield* this.ev(n.b);
      case 'assign': {
        // gcc's order, as gdb shows it: the parts of the right side, then the address of the left side,
        // then the last operation of the right side, then the store.
        const b = n.b, parts = PARTS[b.op];
        let addr, v;
        if (parts === 2) {
          const x = yield* this.ev(b.a), y = yield* this.ev(b.b);
          addr = yield* this.lv(n.a);
          if (b.ln && this.at(b.ln, b)) yield;
          v = this.calc(b, x, y);
        } else if (parts === 1) {
          const x = b.op === 'member' ? yield* this.lv(b) : yield* this.ev(b.a);
          addr = yield* this.lv(n.a);
          if (b.ln && this.at(b.ln, b)) yield;
          v = b.op === 'member' ? this.load(x, b.t) : this.calc(b, x);
        } else if (parts === 3) {
          const vals = yield* this.callArgs(b);
          addr = yield* this.lv(n.a);
          v = yield* this.invoke(b, vals);
        } else {
          addr = yield* this.lv(n.a);
          v = yield* this.ev(b);
        }
        if (n.ln && this.at(n.ln, n)) yield;
        this.store(addr, n.t, v);
        return v;
      }
      case 'assign2': {
        const addr = yield* this.lv(n.a), b = yield* this.ev(n.b);
        if (this.at(n.ln, n)) yield;
        const cur = this.load(addr, n.t);
        const r = n.ptr ? (cur + (n.o === '+' ? b : -b) * n.ptr) >>> 0 : cvt(arith(n.o, cvt(cur, n.t, n.ct), b, n.ct), n.ct, n.t);
        this.store(addr, n.t, r);
        return r;
      }
      case 'inc': {
        const addr = yield* this.lv(n.a);
        if (this.at(n.ln, n)) yield;
        const cur = this.load(addr, n.t), nv = norm(cur + n.d * n.scale, n.t);
        this.store(addr, n.t, nv);
        return n.prefix ? nv : cur;
      }
      case 'call': return yield* this.invoke(n, yield* this.callArgs(n));
    }
    throw new Error('internal error: expression ' + n.op);
  }
  // the plain arithmetic of an operation whose operands are already known
  calc(n, a, b) {
    switch (n.op) {
      case 'bin': return arith(n.o, a, b, n.ct);
      case 'cmp': return compare(n.o, a, b);
      case 'padd': return (a + b * n.scale) >>> 0;
      case 'pdiff': return ((a - b) / n.scale) | 0;
      case 'deref': return this.load(a, n.t);
      case 'cast': return cvt(a, n.a.t, n.t);
      case 'not': return a ? 0 : 1;
      case 'neg': return norm(-a, n.t);
      default: return norm(~a, n.t);
    }
  }
  *callArgs(n) {
    const a = n.args, vals = new Array(a.length);
    for (let i = a.length - 1; i >= 0; i--) vals[i] = yield* this.ev(a[i]);       // right to left, as gcc does on a PC
    return vals;
  }
  *invoke(n, vals) {
    if (this.at(n.ln, n)) yield;
    if (n.lib) return n.lib.gen ? yield* n.lib.fn(this, vals, n) : n.lib.fn(this, vals, n);
    const fn = n.fn, a = n.args;
    if (n.dyn) for (let i = 0; i < fn.params.length && i < a.length; i++) vals[i] = cvt(vals[i], a[i].t, fn.params[i].type);
    const r = yield this.call(fn, vals);                             // handed to pump(), which sends back the result
    if (n.tmp === undefined) return n.dyn ? cvt(r, fn.type.ret, n.t) : r;
    this.store(this.fp + n.tmp, n.t, r);                             // a returned struct is copied out of the finished function at once
    return this.fp + n.tmp;
  }
  // address of an expression that names a place in memory
  *lv(n) {
    switch (n.op) {
      case 'var': return n.sym.kind === 'global' ? n.sym.addr : this.fp + n.sym.off;
      case 'deref': return yield* this.ev(n.a);
      case 'str': return n.addr;
      case 'member': return ((n.a.lv ? yield* this.lv(n.a) : yield* this.ev(n.a)) + n.off) >>> 0;
    }
    return yield* this.ev(n);              // a struct that is a value, not a place (what a function returned): ev gives its address
  }

  // ----- what the debugger shows -----
  frame(fi = 0) { return this.frames[this.frames.length - 1 - fi]; }
  // call stack, innermost first
  stack() {
    const out = [];
    for (let i = this.frames.length - 1; i >= 0; i--) {
      const fr = this.frames[i];
      out.push({ fn: fr.fn.name, file: fr.fn.pos.file, line: fr.line || fr.fn.pos.line, args: fr.fn.params.map(p => `${p.name}=${this.desc(p.name, p.type, fr.base + p.off).value}`).join(', ') });
    }
    return out;
  }
  // {args, locals} of a frame, as trees of {name, type, value, kids}
  vars(fi = 0) {
    const fr = this.frame(fi), locals = [];
    if (!fr) return { args: [], locals };
    const show = s => this.desc(s.name, s.type, s.kind === 'global' ? s.addr : fr.base + s.off);
    for (let sc = fr.scope; sc && sc !== fr.fn.unit.scope; sc = sc.parent) {
      for (const s of sc.vars.values()) if (s.kind === 'local' || (s.kind === 'global' && s.local)) locals.push(show(s));
    }
    return { args: fr.fn.params.map(show), locals };
  }
  // evaluates a watch expression in a frame; {name, type, value, kids} or {name, error}
  watch(text, fi = 0) {
    const fr = this.frame(fi);
    if (!fr) return { name: text, error: 'the program is not running' };
    const fp = this.fp;
    try {
      const p = new Parser(lex(text, '<watch>'), this.prog, fr.fn.unit);
      p.watch = true; p.fn = fr.fn; p.scope = fr.scope;
      const e = p.exprRaw();
      if (p.tok.k !== 'eof') p.fail(`syntax error near ${p.desc()}`);
      this.fp = fr.base; this.muted = true;                 // looking must not move the program
      const done = g => { const r = g.next(); if (!r.done) throw new CompileError('this cannot be watched'); return r.value; };
      if (e.lv && e.op !== 'num') return this.desc(text, e.t, done(this.lv(e)));
      return { name: text, type: typeName(e.t), value: e.t.k === 'void' ? 'void' : this.show(done(this.ev(e)), e.t), kids: null };
    } catch (e) {
      if (e instanceof CompileError) return { name: text, error: e.message };
      if (e instanceof CSignal) return { name: text, error: e.msg };
      throw e;
    } finally { this.fp = fp; this.muted = false; }
  }
  // a variable at an address, as gdb prints it
  desc(name, t, addr) {
    const node = { name, type: typeName(t), value: '', kids: null };
    try {
      if (t.k === 'struct') {
        this.idx(addr, t.size, false);
        node.st = true;                    // the page shows it as {name = value, ...}
        node.kids = t.fields.map(f => this.desc(f.name, f.type, addr + f.off));
      } else if (t.k !== 'arr') node.value = this.show(this.load(addr, t), t);
      else {
        const n = Math.min(t.n, 200);
        if (isCharType(t.of)) node.value = this.quote(addr, t.n);
        else this.idx(addr, t.size, false);
        node.kids = [];
        for (let i = 0; i < n; i++) node.kids.push(this.desc(`[${i}]`, t.of, addr + i * t.of.size));
        if (t.n > n) node.kids.push({ name: '...', type: '', value: `${t.n - n} more`, kids: null });
      }
    } catch (e) {
      if (!(e instanceof CSignal)) throw e;
      node.value = `<Cannot access memory at address 0x${(addr >>> 0).toString(16)}>`;
      node.kids = null;
    }
    return node;
  }
  show(v, t) {
    if (t.k === 'ptr') {
      let s = '0x' + v.toString(16);
      if (v && isCharType(t.to)) try { s += ' ' + this.quote(v, 200); } catch (e) { if (!(e instanceof CSignal)) throw e; }
      return s;
    }
    if (t.k === 'flt') return (v < 0 || Object.is(v, -0) ? '-' : '') + floatStr(v, 'g', t.size === 4 ? 9 : 17, false);
    if (t.size !== 1) return String(v);
    const c = v & 255, esc = { 0: '\\000', 9: '\\t', 10: '\\n', 13: '\\r', 39: "\\'", 92: '\\\\' };
    return `${v} '${esc[c] || (c >= 32 && c < 127 ? String.fromCharCode(c) : '\\' + c.toString(8).padStart(3, '0'))}'`;
  }
  quote(addr, max) {
    const b = [];
    for (let a = addr; b.length < max; a++) { const c = this.u8[this.idx(a, 1, false)]; if (!c) break; b.push(c); }
    return '"' + new TextDecoder().decode(new Uint8Array(b)).replace(/[\\"]/g, '\\$&').replace(/\n/g, '\\n').replace(/\t/g, '\\t').replace(/[\x00-\x1f]/g, ch => '\\' + ch.charCodeAt(0).toString(8).padStart(3, '0')) + '"';
  }
}

const api = { compile, Session };
if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.CC = api;
})(typeof self !== 'undefined' ? self : this);
