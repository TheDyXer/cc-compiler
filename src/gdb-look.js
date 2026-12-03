// gdb's side of the Pointers and Memory windows, in gdb's own Python (engine-gcc.js loads it when one of them asks).
// -cc-look MAXOBJ TRACKED answers for the paused program (TRACKED: 1 when the heap tracker's command is loaded too):
//   frames: innermost first, up to main, at most 64: { fn, file, line, vars }      globals: the program's own variables outside functions
//   a variable: { n name, t type, a address, s size, f file, l line of its declaration, set, rows }
//     set: 1 it has had its turn, 0 the program has not come to its line yet (its value is garbage), 2 a call in its own line is under way
//     rows: what to show of it, [{ n, v text, to }], to = the address a pointer holds
//   ptrs: every pointer in a variable or in a block: { n, t, at, to, fr frame number | -1 global | -2 in a block, own address of
//     the variable or block it lies in, f, l, set, k, lb, tf, tl }. k says what it points to:
//     null | var (lb its name, tf:tl its declaration) | end (just past the end of lb) | fn | text (lb the characters) | static
//     | stack (no variable there) | far (the stack of a call further out than the frames) | dead (below the stack: a function
//     that has returned) | mem (readable) | bad (not readable)
//     A block from malloc is mem here: heap.js knows the blocks, freed ones too.
//   objs: the blocks in use that pointers lead to, by the tracker's log: { a, s, t, rows }, at most MAXOBJ
//   low, top: where the stack in use begins and ends; top 0: not known yet (main has not been among the frames)
// No imports: each module is a file the visitor would have to download.
export const LOOK_PY_SOURCE = `import gdb
PTR, ARR, STR, UNI, REF = gdb.TYPE_CODE_PTR, gdb.TYPE_CODE_ARRAY, gdb.TYPE_CODE_STRUCT, gdb.TYPE_CODE_UNION, gdb.TYPE_CODE_REF
def plain(t):
    return t.strip_typedefs().unqualified()
def inside(t, off, want):
    # the part at byte off of something of type t, as C writes it: [2].next
    p = ""
    for _ in range(9):
        t = plain(t)
        if off == 0 and (want.code == gdb.TYPE_CODE_VOID or str(t) == str(want)):
            break
        if t.code == ARR and t.target().sizeof:
            n = t.target().sizeof
            p += "[%d]" % (off // n)
            off %= n
            t = t.target()
        elif t.code in (STR, UNI):
            for f in t.fields():
                if hasattr(f, "bitpos") and f.name and not f.is_base_class and f.bitpos // 8 <= off < f.bitpos // 8 + max(f.type.sizeof, 1):
                    p += "." + f.name
                    off -= f.bitpos // 8
                    t = f.type
                    break
            else:
                break
        else:
            break
    return p, off
class Look(gdb.MICommand):
    def __init__(self):
        super().__init__("-cc-look")
        self.parts = None
        self.top = 0
    def invoke(self, argv):
        self.inf = gdb.selected_inferior()
        self.ptrs, self.seen, maxobj, tracked = [], {}, int(argv[0]), argv[1] == "1"
        frames, f = [], gdb.newest_frame()
        while f is not None and len(frames) < 64:
            frames.append(f)
            if f.name() == "main":
                break
            f = f.older()
        self.low = int(frames[0].read_register("sp"))
        main = frames[-1].name() == "main"
        if main and not self.top:
            self.top = self.begins(frames[-1])      # main runs once: where its frame begins holds for the whole run
        self.edge = self.top if main else self.begins(frames[-1])      # above it: calls not shown
        out, self.vars, todo = [], [], []
        for k, f in enumerate(frames):
            sal, vs = f.find_sal(), []
            file = sal.symtab.filename if sal.symtab else ""
            try:
                b = f.block()
            except RuntimeError:
                b = None
            first = 0
            if k == 0 and sal.symtab and sal.line:
                pcs = [e.pc for e in sal.symtab.linetable().line(sal.line) or ()]
                first = min(pcs) if pcs else 0
            while b is not None and not (b.is_global or b.is_static):
                for s in b:
                    if (s.is_variable or s.is_argument) and not (s.symtab and s.symtab.filename.startswith("/usr/")):
                        on = 1
                        if not s.is_argument and s.addr_class != gdb.SYMBOL_LOC_STATIC and s.symtab and s.symtab.filename == file:
                            if s.line > sal.line:
                                on = 0
                            elif s.line == sal.line:
                                on = 2 if k else int(f.pc() != first)
                        self.take(s, f, k, on, vs, todo)
                b = b.superblock
            out.append({"fn": f.name() or "??", "file": file, "line": str(sal.line), "vars": vs})
        gl = []
        for f in frames:
            try:
                b = f.block()
            except RuntimeError:
                continue
            for b in (b.global_block, b.static_block):
                for s in b or ():
                    if s.is_variable and s.symtab and not s.symtab.filename.startswith("/") and (s.name, s.line, s.symtab.filename) not in self.seen:
                        self.seen[(s.name, s.line, s.symtab.filename)] = 1
                        self.take(s, None, -1, 1, gl, todo)
        self.vars.sort(key=lambda v: v[0])
        self.starts = [v[0] for v in self.vars]
        objs = self.blocks(todo, maxobj) if tracked else []
        for p in self.ptrs:
            self.name(p)
        return {"frames": out, "globals": gl, "ptrs": self.ptrs, "objs": objs, "low": str(self.low), "top": str(self.top)}
    def begins(self, f):
        # where a frame begins (the stack grows down from there)
        was = gdb.selected_frame()
        f.select()
        try:
            return int(gdb.execute("info frame", False, True).split("frame at ")[1].split(":")[0], 16)
        except (IndexError, ValueError):
            return 0
        finally:
            was.select()
    def take(self, s, f, k, on, vs, todo):
        try:
            v = s.value(f) if f else s.value()
            a = int(v.address) if v.address is not None else 0
            t = v.type
            d = {"n": s.name, "t": str(t), "a": str(a), "s": str(t.sizeof), "f": s.symtab.filename if s.symtab else "", "l": str(s.line), "set": str(on)}
            own = {"fr": str(k), "own": str(a), "f": d["f"], "l": d["l"], "set": str(on)}
            rows = []
            if on or plain(t).code == PTR:
                self.walk(v, s.name, "", own, rows, todo, 0)
            d["rows"] = rows
            vs.append(d)
            if a:
                self.vars.append((a, t.sizeof, s.name, t, d["f"], d["l"]))
        except (gdb.error, gdb.MemoryError, RuntimeError):
            pass
    def text(self, v):
        try:
            return v.format_string(max_elements=40, max_depth=1, symbols=False)[:80]
        except (gdb.error, gdb.MemoryError):
            return "?"
    def walk(self, v, full, short, own, rows, todo, depth):
        # one value: its rows for the picture, its pointers
        t = plain(v.type)
        if len(rows) > 24:
            return
        if t.code in (PTR, REF):
            try:
                to = int(v) if t.code == PTR else int(v.referenced_value().address)
            except (gdb.error, gdb.MemoryError):
                return
            p = {"n": full, "t": str(v.type), "at": str(int(v.address)) if v.address is not None else "0", "to": str(to)}
            p.update(own)
            p["tt"] = t.target().strip_typedefs()
            self.ptrs.append(p)
            rows.append({"n": short, "v": "", "to": str(to)})
            if to and own["set"] != "0":
                todo.append((to, p["tt"]))
        elif t.code in (STR, UNI) and depth < 3 and not str(t).startswith("std::"):
            for f in t.fields():
                if f.name and hasattr(f, "bitpos"):
                    try:
                        self.walk(v[f], (full + "." if full else "") + f.name if not f.is_base_class else full, (short + "." if short else "") + f.name if not f.is_base_class else short, own, rows, todo, depth + 1)
                    except (gdb.error, gdb.MemoryError):
                        pass
        elif t.code == ARR:
            e = plain(t.target())
            lo, hi = t.range()
            n = hi - lo + 1
            if e.code in (PTR, STR, UNI, ARR) and depth < 3 and not str(e).startswith("std::"):
                for i in range(min(n, 100)):
                    if len(rows) > 24:
                        break
                    self.walk(v[i], "%s[%d]" % (full, i), "%s[%d]" % (short, i), own, rows, todo, depth + 1)
            elif e.sizeof == 1 and e.code != gdb.TYPE_CODE_BOOL and n <= 400:
                rows.append({"n": short, "v": self.text(v), "to": ""})
            else:
                rows.append({"n": short, "v": "{" + ", ".join(self.text(v[i]) for i in range(min(n, 8))) + (", ..." if n > 8 else "") + "}", "to": ""})
        else:
            rows.append({"n": short, "v": self.text(v), "to": ""})
    def blocks(self, todo, most):
        live, objs, done = heap.live, [], set()
        if not live:
            return objs
        at = sorted(live)
        while todo and len(objs) < most:
            to, t = todo.pop(0)
            lo, hi = 0, len(at)
            while lo < hi:
                mid = (lo + hi) // 2
                if at[mid] <= to:
                    lo = mid + 1
                else:
                    hi = mid
            b = at[lo - 1] if lo else -1
            if b < 0 or b in done or to >= b + max(live[b], 1):
                continue
            size, rows = live[b], []
            n = t.sizeof if t.code not in (gdb.TYPE_CODE_VOID, gdb.TYPE_CODE_FUNC) else 0
            if n and n <= size:
                done.add(b)
                own = {"fr": "-2", "own": str(b), "f": "", "l": "0", "set": "1"}
                try:
                    first = gdb.Value(b).cast(gdb.lookup_type("long")).cast(t.pointer())
                    k = size // n
                    if k == 1:
                        self.walk(first.dereference(), "", "", own, rows, todo, 0)
                    elif plain(t).code in (PTR, STR, UNI):
                        for i in range(min(k, 12)):
                            self.walk((first + i).dereference(), "[%d]" % i, "[%d]" % i, own, rows, todo, 1)
                    elif n == 1:
                        rows.append({"n": "", "v": self.text(first.dereference().cast(plain(t).array(min(size, 60) - 1))) if size > 1 else self.text(first.dereference()), "to": ""})
                    else:
                        rows.append({"n": "", "v": "{" + ", ".join(self.text((first + i).dereference()) for i in range(min(k, 8))) + (", ..." if k > 8 else "") + "}", "to": ""})
                except (gdb.error, gdb.MemoryError):
                    pass
            objs.append({"a": str(b), "s": str(size), "t": str(t), "rows": rows})
            done.add(b)
        return objs
    def name(self, p):
        to, t = int(p["to"]), p.pop("tt")
        p.update({"k": "", "lb": "", "tf": "", "tl": "0"})
        if not to:
            p["k"] = "null"
            return
        if t.code == gdb.TYPE_CODE_FUNC:
            try:
                b = gdb.block_for_pc(to)
                while b is not None and b.function is None:
                    b = b.superblock
                if b is not None and b.start == to:
                    s = b.function
                    p.update({"k": "fn", "lb": s.name + "()", "tf": s.symtab.filename if s.symtab else "", "tl": str(s.line)})
                    return
                m = gdb.execute("info symbol %d" % to, False, True)
                if not m.startswith("No symbol"):
                    p.update({"k": "fn", "lb": m.split(" ")[0] + "()"})
                    return
            except (gdb.error, RuntimeError):
                pass
        lo, hi = 0, len(self.starts)
        while lo < hi:
            mid = (lo + hi) // 2
            if self.starts[mid] <= to:
                lo = mid + 1
            else:
                hi = mid
        for k in range(lo - 1, max(lo - 4, -1), -1):
            a, size, n, vt, f, l = self.vars[k]
            if a <= to < a + max(size, 1):
                path, off = inside(vt, to - a, plain(t))
                p.update({"k": "var", "lb": n + path + (" + %d bytes" % off if off else ""), "tf": f, "tl": l})
                # one past the end of an array often is the start of what lies behind it: the type of the pointer decides
                if to == a and str(plain(vt)) != str(plain(t)) and k:
                    b = self.past(to, t, k)
                    if b:
                        p.update(b)
                return
        b = self.past(to, t, lo)
        if b:
            p.update(b)
            return
        if self.low <= to < self.edge:
            p["k"] = "stack"
            return
        if self.low - 8388608 <= to < self.low:
            p["k"] = "dead"
            return
        if self.parts is None:
            self.parts = []
            for l in gdb.execute("info files", False, True).splitlines():
                w = l.split()
                if len(w) >= 5 and w[1] == "-" and w[3] == "is":
                    self.parts.append((int(w[0], 16), int(w[2], 16), w[4]))
        sec = next((n for a, b, n in self.parts if a <= to < b), "")
        if sec and plain(t).sizeof == 1 and not sec.startswith((".bss", ".data")):
            try:
                p.update({"k": "text", "lb": gdb.Value(to).cast(gdb.lookup_type("char").pointer()).string("latin-1", "replace", 60)})
                return
            except (gdb.error, gdb.MemoryError):
                try:
                    p.update({"k": "text", "lb": gdb.Value(to).cast(gdb.lookup_type("char").pointer()).string("latin-1", "replace")[:60]})
                    return
                except (gdb.error, gdb.MemoryError):
                    pass
        if sec:
            p["k"] = "static"
            return
        try:
            self.inf.read_memory(to, 1)
            # up to main's frame, or while it is not known up to the 8 MB a stack has here
            p["k"] = "far" if self.low <= self.edge <= to < (self.top or self.low + 8388608) else "mem"
        except gdb.MemoryError:
            p["k"] = "bad"
    def past(self, to, t, k):
        for j in range(k - 1, max(k - 5, -1), -1):
            a, size, n, vt, f, l = self.vars[j]
            v = plain(vt)
            if a + size == to and v.code == ARR and str(plain(v.target())) == str(plain(t)):
                return {"k": "end", "lb": n, "tf": f, "tl": l}
        return None
Look()
`;
