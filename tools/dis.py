"""Linear Thumb-2 disassembly with literal-pool annotation.
Usage: dis.py image.bin base_hex out.txt"""
import sys, struct
from capstone import Cs, CS_ARCH_ARM, CS_MODE_THUMB, CS_MODE_MCLASS

img = open(sys.argv[1], "rb").read()
base = int(sys.argv[2], 16)
md = Cs(CS_ARCH_ARM, CS_MODE_THUMB | CS_MODE_MCLASS)
md.detail = False
out = open(sys.argv[3], "w")

def word(addr):
    o = addr - base
    return struct.unpack_from("<I", img, o)[0] if 0 <= o <= len(img) - 4 else None

def cstr(addr):
    o = addr - base
    if not (0 <= o < len(img)): return None
    e = img.find(b"\0", o, o + 80)
    s = img[o:e] if e > o else b""
    return s.decode() if len(s) >= 3 and all(32 <= c < 127 for c in s) else None

off = 0
while off < len(img) - 1:
    got = False
    for ins in md.disasm(img[off:], base + off):
        got = True
        note = ""
        if ins.mnemonic.startswith("ldr") and "[pc" in ins.op_str:
            try:
                imm = int(ins.op_str.split("#")[-1].rstrip("]"), 0)
            except ValueError:
                imm = 0
            a = ((ins.address + 4) & ~3) + imm
            v = word(a)
            if v is not None:
                note = "  ; =0x%08x" % v
                s = cstr(v)
                if s: note += ' "%s"' % s
        out.write("%08x: %-8s %s%s\n" % (ins.address, ins.mnemonic, ins.op_str, note))
        off = ins.address - base + ins.size
    if not got or off < len(img) - 1:
        out.write("%08x: .short 0x%04x\n" % (base + off, struct.unpack_from("<H", img, off)[0]))
        off += 2
print("done")
