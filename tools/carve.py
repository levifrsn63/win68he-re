"""Carve embedded firmware from the updater and fingerprint the MCU from peripheral addresses."""
import sys, struct, re, collections

exe = open(sys.argv[1], "rb").read()
outdir = sys.argv[2]

# PE sections, to know which section holds the blob and its bounds
pe = struct.unpack_from("<I", exe, 0x3C)[0]
nsec = struct.unpack_from("<H", exe, pe + 6)[0]
opt = struct.unpack_from("<H", exe, pe + 20)[0]
secs = []
for i in range(nsec):
    o = pe + 24 + opt + 40 * i
    name = exe[o:o + 8].rstrip(b"\0").decode()
    vsize, va, rsize, rptr = struct.unpack_from("<4I", exe, o + 8)
    secs.append((name, rptr, rsize)); print("section %-8s raw=%08x..%08x" % (name, rptr, rptr + rsize))

BL = 0x2CFE08
APP = 0x2D3E08
# find end of app: scan forward for a long run of 0x00/0xFF or the next non-firmware structure
end = APP
run = 0
i = APP
while i < len(exe):
    b = exe[i]
    run = run + 1 if b in (0x00, 0xFF) else 0
    if run >= 512:
        end = i - run + 1; break
    i += 1
print("bootloader %08x..%08x (%d bytes)" % (BL, APP, APP - BL))
print("app        %08x..%08x (%d bytes)" % (APP, end, end - APP))
open(outdir + "/bootloader_0x08000000.bin", "wb").write(exe[BL:APP])
app = exe[APP:end]
open(outdir + "/app_0x08004000.bin", "wb").write(app)

# Fingerprint: count 32-bit literal constants in peripheral space
def lits(blob):
    c = collections.Counter()
    for off in range(0, len(blob) - 3, 2):
        v = struct.unpack_from("<I", blob, off)[0]
        if 0x40000000 <= v < 0x60000000 or 0xE0000000 <= v < 0xE0100000:
            c[v & ~0x3FF] += 1
    return c
for name, blob in (("bootloader", exe[BL:APP]), ("app", app)):
    print("--- %s peripheral pages (addr & ~0x3FF : refs)" % name)
    for a, n in sorted(lits(blob).items()):
        if n >= 2: print("  %08x : %d" % (a, n))
    print("--- %s strings" % name)
    for m in re.finditer(rb"[\x20-\x7e]{5,}", blob):
        print("  %06x %s" % (m.start(), m.group()[:100].decode()))
