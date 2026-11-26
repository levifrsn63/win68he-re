"""Talk to the open-win68he firmware's control interface (VID 0x1209 PID 0x0001, interface 1).

  w68.py info              protocol version, scan frame counter, calibration state
  w68.py raw               raw ADC values for all phases x channels
  w68.py keys [--watch]    per-key rest / threshold / raw / down (live with --watch)
  w68.py boot              reboot into the stock bootloader (erases our header sector; reflash afterwards)
"""
import csv, os, struct, sys, time
import hid

VID, PID = 0x1209, 0x0001
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


def key_names():
    names = {}
    path = os.path.join(ROOT, "docs", "sensor_map.csv")
    rows = [r for r in csv.DictReader(open(path)) if r["logical_index"]]
    rows.sort(key=lambda r: int(r["logical_index"]))
    return [r["key"] for r in rows if not r["key"].startswith("?")]


def open_ctl():
    for d in hid.enumerate(VID, PID):
        if d.get("interface_number") == 1:
            h = hid.device()
            h.open_path(d["path"])
            return h
    sys.exit("open-win68he firmware not found (1209:0001 interface 1)")


def xfer(h, payload):
    h.write(bytes([0]) + bytes(payload) + bytes(64 - len(payload)))   # report id 0 = none
    for _ in range(50):
        r = bytes(h.read(64, 100))
        if r and r[0] == payload[0]:
            return r
    sys.exit("no reply to 0x%02x" % payload[0])


def cmd_info(h):
    r = xfer(h, [0x01])
    ver, frames = struct.unpack_from("<HI", r, 2)
    print("proto v%d  frames=%d  calibrated=%d  keys=%d" % (ver, frames, r[8], r[9]))


def cmd_raw(h):
    for ph in range(7):
        r = xfer(h, [0x02, ph])
        vals = struct.unpack_from("<16H", r, 4)
        print("ph%d " % ph + " ".join("%4d" % v for v in vals))


def read_keys(h, count):
    out = []
    first = 0
    while first < count:
        r = xfer(h, [0x03, first])
        n = r[3]
        for i in range(n):
            rest, th, raw = struct.unpack_from("<3H", r, 4 + 7 * i)
            out.append((rest, th, raw, r[4 + 7 * i + 6]))
        first += n
        if n == 0:
            break
    return out


def cmd_keys(h, watch):
    names = key_names()
    while True:
        ks = read_keys(h, len(names))
        lines = []
        for name, (rest, th, raw, down) in zip(names, ks):
            travel = max(0, rest - raw)
            lines.append("%-8s rest %4d  th %4d  raw %4d  drop %4d %s" % (name, rest, th, raw, travel, "DOWN" if down else ""))
        if watch:
            sys.stdout.write("\x1b[H\x1b[J")
        print("\n".join(lines))
        if not watch:
            return
        time.sleep(0.1)


def cmd_sweep(h, seconds):
    """Record min/max raw per key while the user presses every key all the way down."""
    names = key_names()
    lo = [99999] * len(names)
    hi = [0] * len(names)
    rest = None
    end = time.time() + seconds
    while time.time() < end:
        ks = read_keys(h, len(names))
        if rest is None:
            rest = [k[0] for k in ks]
        for i, (_, _, raw, _) in enumerate(ks):
            lo[i] = min(lo[i], raw)
            hi[i] = max(hi[i], raw)
    print("%-8s %5s %5s %5s %6s" % ("key", "rest", "min", "max", "swing"))
    for i, n in enumerate(names):
        print("%-8s %5d %5d %5d %6d" % (n, rest[i], lo[i], hi[i], rest[i] - lo[i]))


if __name__ == "__main__":
    cmd = sys.argv[1] if len(sys.argv) > 1 else "info"
    h = open_ctl()
    try:
        if cmd == "info":
            cmd_info(h)
        elif cmd == "raw":
            cmd_raw(h)
        elif cmd == "keys":
            cmd_keys(h, "--watch" in sys.argv)
        elif cmd == "sweep":
            cmd_sweep(h, float(sys.argv[2]) if len(sys.argv) > 2 else 30)
        elif cmd == "boot":
            h.write(bytes([0, 0x7E]) + b"BOOT" + bytes(59))
            print("rebooting into bootloader")
        else:
            sys.exit(__doc__)
    finally:
        h.close()
