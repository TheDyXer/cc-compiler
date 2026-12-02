# -cc-scan ADDRESS_OF_LOG: which live heap blocks can no pointer reach any more.
import gdb, struct, bisect
class Scan(gdb.MICommand):
    # roots: variables in scope in each frame, .data and .bss; the blocks themselves are searched word by word
    def invoke(self, argv):
        n=gdb.selected_inferior()
        raw=bytes(n.read_memory(int(argv[0]), 16)); cnt=struct.unpack("<Q",raw[:8])[0]
        ev=bytes(n.read_memory(int(argv[0])+16, cnt*32)) if cnt else b""
        live={}
        for op,a,s,pc in struct.iter_unpack("<QQQQ", ev):
            if op==1: live[a]=(s,pc)
            else: live.pop(a,None)
        starts=sorted(live); seen=set(); todo=[]
        def words(lo,hi):
            lo=(lo+7)&~7
            if hi-lo<8: return
            m=bytes(n.read_memory(lo,(hi-lo)&~7))
            for (w,) in struct.iter_unpack("<Q",m):
                i=bisect.bisect_right(starts,w)-1
                if i>=0:
                    b=starts[i]
                    if b not in seen and w<b+max(live[b][0],1): seen.add(b); todo.append(b)
        f=gdb.newest_frame()
        while f:
            try: bl=f.block()
            except RuntimeError: bl=None
            while bl and not (bl.is_global or bl.is_static):
                for s in bl:
                    if s.is_variable or s.is_argument:
                        v=s.value(f)
                        if v.address is not None: words(int(v.address), int(v.address)+s.type.sizeof)
                bl=bl.superblock
            if f.name()=="main": break
            f=f.older()
        for l in gdb.execute("info files",False,True).splitlines():
            w=l.split()
            if len(w)==5 and w[4] in (".data",".bss"): words(int(w[0],16),int(w[2],16))
        while todo:
            b=todo.pop(); words(b,b+live[b][0])
        return {"live":str(len(live)),"unreachable":[hex(b) for b in starts if b not in seen]}
Scan("-cc-scan")
