# -cc-snap: every variable and pointer in scope, in every frame up to main, with its address and declaration line.
# No json import: each Python module is a file a visitor would have to download. gdb turns the dict into MI itself.
import gdb
PTR=gdb.TYPE_CODE_PTR
def where(sym): return [sym.symtab.filename if sym.symtab else "", sym.line]
def walk(val, name, out, depth):
    t=val.type.strip_typedefs()
    try: addr=int(val.address) if val.address is not None else 0
    except Exception: addr=0
    if t.code==PTR:
        tgt=t.target().strip_typedefs(); to=int(val)
        r={"name":name,"type":str(val.type),"at":addr,"to":to}
        if tgt.code==gdb.TYPE_CODE_FUNC:
            b=gdb.block_for_pc(to)
            while b and not b.function: b=b.superblock
            if b: r["fn"]=[str(b.function)]+where(b.function)
        out.append(r)
    elif depth<3 and t.code==gdb.TYPE_CODE_STRUCT:
        for f in t.fields():
            if f.name: walk(val[f], name+"."+f.name, out, depth+1)
    elif depth<3 and t.code==gdb.TYPE_CODE_ARRAY:
        lo,hi=t.range()
        e=t.target().strip_typedefs().code
        if e in (PTR,gdb.TYPE_CODE_STRUCT):
            for i in range(lo,min(hi,lo+99)+1): walk(val[i], "%s[%d]"%(name,i), out, depth+1)
class Snap(gdb.MICommand):
    def invoke(self, argv):
        out={"frames":[],"globals":[]}
        f=gdb.newest_frame(); lvl=0
        while f and lvl<64:
            fr={"fn":f.name() or "??","sp":int(f.read_register("sp")),"vars":[],"ptrs":[]}
            try: b=f.block()
            except RuntimeError: b=None
            while b and not (b.is_global or b.is_static):
                for s in b:
                    if not (s.is_variable or s.is_argument): continue
                    try:
                        v=s.value(f); fr["vars"].append([s.name,str(s.type),int(v.address) if v.address is not None else 0,s.type.sizeof]+where(s)); walk(v,s.name,fr["ptrs"],0)
                    except Exception as e: fr["vars"].append([s.name,"?"+str(e)])
                b=b.superblock
            out["frames"].append(fr)
            if f.name()=="main": break
            f=f.older(); lvl+=1
        fr=gdb.selected_frame()
        for blk in (fr.block().global_block, fr.block().static_block):
            for s in blk:
                if s.is_variable and s.symtab and s.symtab.filename.endswith(".c"):
                    v=s.value(); out["globals"].append([s.name,str(s.type),int(v.address),s.type.sizeof]+where(s))
        return out
Snap("-cc-snap")
