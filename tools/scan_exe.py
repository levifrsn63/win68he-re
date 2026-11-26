"""Static scan of the vendor updater: interesting strings + candidate ARM Cortex-M vector tables."""
import re, sys, struct

data = open(sys.argv[1], "rb").read()
print("size", len(data))

pat = re.compile(rb"(?i)(artery|at32|gd32|stm32|apm32|wch|ch32|sinowealth|bootloader|iap|upgrade|firmware|\.bin|vid_|pid_|2e3c|c365|7500|update|dfu|isp|flash)")
seen = set()
for m in re.finditer(rb"[\x20-\x7e]{6,}", data):
    s = m.group()
    if pat.search(s) and s not in seen:
        seen.add(s); print("A %08x %s" % (m.start(), s[:120].decode()))
for m in re.finditer(rb"(?:[\x20-\x7e]\x00){6,}", data):
    s = m.group().decode("utf-16le")
    if pat.search(s.encode()) and s not in seen:
        seen.add(s); print("W %08x %s" % (m.start(), s[:120]))

# Cortex-M vector table: SP in SRAM (0x2000_0000..0x2010_0000), reset handler in flash 0x0800_0000.. odd (thumb)
print("--- vector table candidates")
for off in range(0, len(data) - 64, 4):
    sp, rst, nmi, hf = struct.unpack_from("<4I", data, off)
    if 0x20000000 < sp <= 0x20100000 and sp % 4 == 0 and 0x08000000 <= rst < 0x08100000 and rst & 1 \
       and 0x08000000 <= nmi < 0x08100000 and nmi & 1 and 0x08000000 <= hf < 0x08100000 and hf & 1:
        print("VT @%08x sp=%08x reset=%08x nmi=%08x hardfault=%08x" % (off, sp, rst, nmi, hf))

# Entropy per 64KB block, to spot an encrypted/compressed blob
import math
print("--- entropy per 64K")
for off in range(0, len(data), 65536):
    blk = data[off:off + 65536]
    c = [0] * 256
    for b in blk: c[b] += 1
    e = -sum(x / len(blk) * math.log2(x / len(blk)) for x in c if x)
    print("%08x %.2f" % (off, e))
