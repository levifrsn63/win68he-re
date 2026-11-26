"""Run the stock bootloader/app in Unicorn and log every peripheral register access.

Gives the exact clock / GPIO / ADC / DMA / timer / USB init sequences without reading vendor-library code.

Usage:
  emu.py <bootloader.bin> <app.bin> <entry: bl|app> <max_insns> <out.log> <main_hex> [stop_pc_hex ...]

Peripheral reads return the last value written, plus "ready" bits from READY_BITS so wait-loops finish.
If a loop spins too long, the emulator reports the PC and the register it polls, so a rule can be added.
"""
import sys, struct, collections
from unicorn import Uc, UC_ARCH_ARM, UC_MODE_THUMB, UC_MODE_MCLASS, UC_HOOK_MEM_READ, UC_HOOK_MEM_WRITE, UC_HOOK_CODE, UcError
from unicorn.arm_const import UC_ARM_REG_PC, UC_ARM_REG_SP, UC_ARM_REG_LR, UC_ARM_REG_R0

bl = open(sys.argv[1], "rb").read()
app = open(sys.argv[2], "rb").read()
entry = sys.argv[3]
max_insns = int(sys.argv[4])
out = open(sys.argv[5], "w")
stops = {int(x, 16) for x in sys.argv[7:]}

FLASH, SRAM = 0x08000000, 0x20000000
NAMES = [
    (0x40000000, 0x400, "TMR2"), (0x40000400, 0x400, "TMR3"), (0x40000800, 0x400, "TMR4"), (0x40000C00, 0x400, "TMR5"),
    (0x40001000, 0x400, "TMR6"), (0x40001400, 0x400, "TMR7"), (0x40001800, 0x400, "TMR12"), (0x40001C00, 0x400, "TMR13"),
    (0x40002000, 0x400, "TMR14"), (0x40002800, 0x400, "ERTC"), (0x40002C00, 0x400, "WWDT"), (0x40003000, 0x400, "WDT"),
    (0x40003800, 0x400, "SPI2"), (0x40003C00, 0x400, "SPI3"), (0x40004400, 0x400, "USART2"), (0x40004800, 0x400, "USART3"),
    (0x40005400, 0x400, "I2C1"), (0x40005800, 0x400, "I2C2"), (0x40005C00, 0x400, "I2C3"), (0x40007000, 0x400, "PWC"),
    (0x40010000, 0x400, "TMR1"), (0x40010400, 0x400, "TMR8"), (0x40011000, 0x400, "USART1"), (0x40011400, 0x400, "USART6"),
    (0x40012000, 0x100, "ADC1"), (0x40012100, 0x100, "ADC2"), (0x40012200, 0x100, "ADC3"), (0x40012300, 0x100, "ADCCOM"),
    (0x40013000, 0x400, "SPI1"), (0x40013800, 0x400, "SCFG"), (0x40013C00, 0x400, "EXINT"), (0x40014000, 0x400, "TMR9"),
    (0x40014400, 0x400, "TMR10"), (0x40014800, 0x400, "TMR11"), (0x40017400, 0x400, "TMR20"),
    (0x40020000, 0x400, "GPIOA"), (0x40020400, 0x400, "GPIOB"), (0x40020800, 0x400, "GPIOC"), (0x40020C00, 0x400, "GPIOD"),
    (0x40021000, 0x400, "GPIOE"), (0x40023000, 0x400, "CRC"), (0x40023800, 0x400, "CRM"), (0x40023C00, 0x400, "FLASH"),
    (0x40026000, 0x400, "EDMA"), (0x40026400, 0x400, "DMA1"), (0x40026800, 0x400, "DMA2"),
    (0x50000000, 0x40000, "OTGFS1"), (0x40040000, 0x40000, "OTGFS2"),
    (0xE000E010, 0x10, "SYSTICK"), (0xE000E100, 0x500, "NVIC"), (0xE000ED00, 0x90, "SCB"), (0xE0042000, 0x10, "DBG"),
]

def pname(a):
    for b, s, n in NAMES:
        if b <= a < b + s:
            return "%s+0x%03x" % (n, a - b)
    return "?"

# register -> bits always reported set on read (so wait loops pass)
READY_BITS = {
    0x40023800: (1 << 1) | (1 << 17) | (1 << 25) | (1 << 26),   # CRM_CTRL: HICKSTBL, HEXTSTBL, PLLSTBL, bit26 (HICK48 ready?)
    0x40023870: (1 << 1),                            # CRM_BPDC/LEXT ready
    0xE000E010: (1 << 16),                           # SysTick CTRL COUNTFLAG
    0x40020410: (1 << 8),                            # GPIOB IDR: PB8 high (no forced-bootloader strap)
    0x40023874: (1 << 1),                            # CRM_CTRLSTS LICKSTBL
    0x40023C0C: 0,                                   # FLASH_STS (busy=0)
    0x40012000: (1 << 1) | (1 << 6),                 # ADC1_STS: OCCE, RDY
    0x40012100: (1 << 1) | (1 << 6),
    0x40012200: (1 << 1) | (1 << 6),
}
regs = {}
# register -> bits hardware clears by itself (calibration done etc.)
SELF_CLEAR = {0x40012008: (1 << 2) | (1 << 3), 0x40012108: (1 << 2) | (1 << 3), 0x40012208: (1 << 2) | (1 << 3)}
DBG_IDCODE = 0x70084540  # placeholder; bits 12..14 pick sector size in the bootloader

mu = Uc(UC_ARCH_ARM, UC_MODE_THUMB | UC_MODE_MCLASS)
mu.mem_map(FLASH, 0x400000)
mu.mem_map(0x1FFF0000, 0x10000)
mu.mem_map(SRAM, 0x80000)
mu.mem_map(0x40000000, 0x80000)
mu.mem_map(0x50000000, 0x40000)
mu.mem_map(0xE0000000, 0x100000)
mu.mem_write(FLASH, bl)
mu.mem_write(0x08004000, app)
mu.mem_write(0x1FFFF7E0, struct.pack("<H", 1024))  # flash size KB (guess; only bounds the IAP window)

def is_periph(a):
    return 0x40000000 <= a < 0x40080000 or 0x50000000 <= a < 0x50040000 or 0xE0000000 <= a < 0xE0100000

log_count = collections.Counter()

def on_read(uc, access, addr, size, value, user):
    if not is_periph(addr):
        return
    a4 = addr & ~3
    v = regs.get(a4, 0)
    if a4 == 0x40023808:  # CRM_CFG: mirror SCLKSEL (bits1:0) into SCLKSTS (bits3:2)
        v = (v & ~0xC) | ((v & 3) << 2)
    if a4 == 0xE0042000:
        v = DBG_IDCODE
    v |= READY_BITS.get(a4, 0)
    if a4 in SELF_CLEAR:
        v &= ~SELF_CLEAR[a4]
        regs[a4] = regs.get(a4, 0) & ~SELF_CLEAR[a4]
    uc.mem_write(a4, struct.pack("<I", v & 0xFFFFFFFF))
    key = ("R", a4, uc.reg_read(UC_ARM_REG_PC))
    log_count[key] += 1
    if log_count[key] <= 2:
        out.write("R %-16s %08x -> %08x  @pc %08x\n" % (pname(a4), a4, v, uc.reg_read(UC_ARM_REG_PC)))

def on_write(uc, access, addr, size, value, user):
    if not is_periph(addr):
        return
    a4 = addr & ~3
    old = regs.get(a4, 0)
    shift = (addr & 3) * 8
    mask = ((1 << (size * 8)) - 1) << shift
    new = (old & ~mask) | ((value << shift) & mask)
    regs[a4] = new
    out.write("W %-16s %08x <- %08x  @pc %08x\n" % (pname(a4), a4, new, uc.reg_read(UC_ARM_REG_PC)))

pcs = collections.Counter()
state = {"n": 0}

def on_code(uc, addr, size, user):
    state["n"] += 1
    pcs[addr] += 1
    if addr in stops:
        out.write("## stop at %08x\n" % addr)
        uc.emu_stop()
    if pcs[addr] == 200000:
        out.write("## hot loop at %08x\n" % addr)

mu.hook_add(UC_HOOK_MEM_READ, on_read)
mu.hook_add(UC_HOOK_MEM_WRITE, on_write)
import os
if os.environ.get('EMU_TRACE'):
    mu.hook_add(UC_HOOK_CODE, on_code)
else:
    for a_ in stops:
        mu.hook_add(UC_HOOK_CODE, on_code, begin=a_, end=a_)

img = bl if entry == "bl" else app
sp, reset = struct.unpack_from("<II", img, 0)

def u32(addr):
    return struct.unpack("<I", mu.mem_read(addr, 4))[0]

def ldr_lit(insn_addr):
    """Value loaded by a 16-bit 'ldr rX, [pc, #imm8*4]' at insn_addr."""
    imm = struct.unpack("<H", mu.mem_read(insn_addr, 2))[0] & 0xFF
    return u32(((insn_addr + 4) & ~3) + imm * 4)

if entry == "raw":
    # GCC-built image (our own firmware): just run from its reset vector.
    END = 0x0FFFFFF0
    mu.reg_write(UC_ARM_REG_SP, sp)
    mu.reg_write(UC_ARM_REG_LR, END | 1)
    out.write("## --- raw reset %08x sp %08x\n" % (reset, sp))
    try:
        mu.emu_start(reset | 1, END, count=max_insns)
    except UcError as e:
        out.write("## error %s at pc %08x\n" % (e, mu.reg_read(UC_ARM_REG_PC)))
    out.write("## executed, final pc %08x\n" % mu.reg_read(UC_ARM_REG_PC))
    print("done raw, pc", hex(mu.reg_read(UC_ARM_REG_PC)))
    sys.exit(0)

# reset handler: ldr r0,=SystemInit; blx r0; ldr r0,=__main; bx r0
r = reset & ~1
sysinit, main_rt = ldr_lit(r), ldr_lit(r + 4)
out.write("## SystemInit %08x  __main %08x\n" % (sysinit, main_rt))

END = 0x0FFFFFF0  # unmapped return address that ends a run

def run(start, count):
    mu.reg_write(UC_ARM_REG_LR, END | 1)
    try:
        mu.emu_start(start | 1, END, count=count)
    except UcError as e:
        out.write("## error %s at pc %08x\n" % (e, mu.reg_read(UC_ARM_REG_PC)))

mu.reg_write(UC_ARM_REG_SP, sp)
out.write("## --- SystemInit\n")
run(sysinit, 200000)

# Scatter-load in Python (Keil __decompress1 + zero-init); Unicorn mis-runs the runtime's own loop.
m0 = main_rt & ~1
tbl_ptr = ((m0 + 8 + 4) & ~3) + 0x28          # 'adr r0, #0x28' at __main+8
s0 = tbl_ptr + struct.unpack("<i", mu.mem_read(tbl_ptr, 4))[0]
e0 = tbl_ptr + struct.unpack("<i", mu.mem_read(tbl_ptr + 4, 4))[0]

def decompress(src, dst, size):
    i, o, end = src, dst, dst + size
    rd = lambda a: mu.mem_read(a, 1)[0]
    while o < end:
        tok = rd(i); i += 1
        nlit = tok & 7
        if nlit == 0:
            nlit = rd(i); i += 1
        nrun = tok >> 4
        if nrun == 0:
            nrun = rd(i); i += 1
        for _ in range(nlit - 1):
            mu.mem_write(o, bytes([rd(i)])); i += 1; o += 1
        if tok & 8:
            off = rd(i); i += 1
            for _ in range(nrun + 2):
                mu.mem_write(o, bytes(mu.mem_read(o - off, 1))); o += 1
        else:
            for _ in range(nrun - 1):
                mu.mem_write(o, b"\0"); o += 1

for a in range(s0, e0, 16):
    src, dst, size, fn = struct.unpack("<4I", mu.mem_read(a, 16))
    if a == s0:
        decompress(src, dst, size)
    else:
        mu.mem_write(dst, bytes(size))
    out.write("## scatter %08x -> %08x size %x fn %08x\n" % (src, dst, size, fn))

main = int(sys.argv[6], 16)
out.write("## --- main %08x\n" % main)
mu.reg_write(UC_ARM_REG_SP, sp)
run(main, max_insns)
out.write("## executed %d insns, final pc %08x\n" % (state["n"], mu.reg_read(UC_ARM_REG_PC)))
print("done", state["n"], "insns, pc", hex(mu.reg_read(UC_ARM_REG_PC)))
