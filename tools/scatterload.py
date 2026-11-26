"""Emulate Keil/ARMCC __scatterload for the WIN68 HE app image to rebuild initial RAM (.data/.bss).

Usage: scatterload.py app_full_0x08004000.bin out_ram.bin
Writes a RAM image based at 0x20000000.
"""
import struct, sys

BASE = 0x08004000
img = open(sys.argv[1], "rb").read()

def rd(addr, n):
    o = addr - BASE
    return img[o:o + n]

def u32(addr):
    return struct.unpack("<I", rd(addr, 4))[0]

# adr r0, #0x28 at 0x080041e8 -> (0x080041e8 + 4) & ~3 + 0x28
tbl_ptr = ((0x080041E8 + 4) & ~3) + 0x28
start = tbl_ptr + struct.unpack("<i", rd(tbl_ptr, 4))[0]
end = tbl_ptr + struct.unpack("<i", rd(tbl_ptr + 4, 4))[0]
print("region table %08x..%08x" % (start, end))

ram = bytearray(0x40000)

def decompress1(src, dst, size):
    """ARM __decompress1 (Keil RW compression), as disassembled at 0x0800421c."""
    i = src - BASE
    out_end = dst + size
    out = dst
    while out < out_end:
        tok = img[i]; i += 1
        lit = tok & 7
        if lit == 0:
            lit = img[i]; i += 1
        run = tok >> 4
        if run == 0:
            run = img[i]; i += 1
        for _ in range(lit - 1):
            ram[out - 0x20000000] = img[i]; i += 1; out += 1
        if tok & 8:
            off = img[i]; i += 1
            run += 2
            s = out - off
            for _ in range(run):
                ram[out - 0x20000000] = ram[s - 0x20000000]; out += 1; s += 1
        else:
            for _ in range(run - 1):
                ram[out - 0x20000000] = 0; out += 1

a = start
while a < end:
    src, dst, size, fn = struct.unpack("<4I", rd(a, 16))
    # function pointer is stored relative when bit0 set (subne r3, r7, r3); resolve to absolute
    f = fn
    if fn & 1:
        f = (start - 1 - fn) & 0xFFFFFFFF
    # Keil table entries are position relative: src is relative to the entry address
    print("entry @%08x src=%08x dst=%08x size=%x fn=%08x" % (a, src, dst, size, fn))
    a += 16
    yield_ = (src, dst, size, fn)
    if dst < 0x20000000 or dst + size > 0x20040000:
        continue
    if fn in (0x0800421c | 1, 0x0800421c) or (fn & ~1) == 0x0800421c:
        decompress1(src, dst, size)
    elif (fn & ~1) == 0x08004278:  # zero-init
        pass
    else:
        # unknown helper: assume copy or zero depending on name later
        print("   unknown helper; trying copy")
        ram[dst - 0x20000000:dst - 0x20000000 + size] = rd(src, size)

open(sys.argv[2], "wb").write(ram)
print("ok")
