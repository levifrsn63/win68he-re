"""Host tool for the AULA WIN68 HE USB bootloader (HID IAP, 2E3C:2F00).

Protocol (reverse-engineered from bootloader V3.14.30, see docs/NOTES.md):
  64-byte HID reports, report ID 1 (the bootloader sees the ID as buf[0]).
  01 0C st SH SL LL data..  write chunk; seq = SH<<8|SL, payload len = LL-2 (multiple of 4), bytes XOR 0xFF.
                            seq 0: erase [0x08004000, flash_end) except 0x08021800-0x08021FFF, address := 0x08000000.
                            Words are written only inside [0x08004000, flash_end) minus the protected sector;
                            the address advances 4 per word regardless. seq must be previous+1. seq 0xFFFF = finish
                            (bootloader resets; it starts the app if the header at 0x08010000 is valid).
  reply 01 0C <status>      0 ok, 2 bad sequence.

Commands:
  iap.py plan  <image.bin> [--base 0x08004000]      build packets and verify them against a model of the bootloader
  iap.py flash <image.bin> [--base 0x08004000] --yes
  iap.py update <image.bin|OWNER/REPO> [--tag VERSION] [--sha256 DIGEST] [--yes]
  iap.py stock-image <out.bin>                       write the stock V3.14.30 app (for restoring) from vendor/
  iap.py info                                        read-only probe

Enter the bootloader: unplug, hold S+G+C, plug in, release.
"""
import argparse
import hashlib
import json
import os
import re
import struct
import sys
import time
from pathlib import Path
from urllib.error import URLError
from urllib.parse import quote
from urllib.request import Request, urlopen

VID, PID_BOOT = 0x2E3C, 0x2F00
FLASH_BASE = 0x08000000
APP_MIN = 0x08004000
PROTECTED = (0x08021800, 0x08022000)
FLASH_END = 0x08040000            # AT32F405xC: 256 KB
HEADER_ADDR, HEADER_MAGIC = 0x08010000, 0x5AA57733
RELEASE_ASSET = "win68he_0x08004000.bin"
CHUNK = 56                        # 64 - report id - cmd - status - seq(2) - len, rounded down to a word
SEQ_FINISH = 0xFFFF
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


# ---------------------------------------------------------------- packets
def build_stream(image, base):
    if base < APP_MIN:
        sys.exit("refusing: image base below 0x08004000 would target the bootloader")
    stream = b"\xFF" * (base - FLASH_BASE) + image
    stream += b"\xFF" * (-len(stream) % 4)
    if FLASH_BASE + len(stream) > FLASH_END:
        sys.exit("image too large for 256 KB flash")
    return stream


def build_packets(stream):
    pkts = []
    nchunks = (len(stream) + CHUNK - 1) // CHUNK
    if nchunks >= SEQ_FINISH:
        sys.exit("too many chunks")
    for seq in range(nchunks):
        data = stream[seq * CHUNK:(seq + 1) * CHUNK]
        body = bytes(b ^ 0xFF for b in data)
        pkts.append(bytes([0x01, 0x0C, 0x00, seq >> 8, seq & 0xFF, len(data) + 2]) + body)
    pkts.append(bytes([0x01, 0x0C, 0x00, 0xFF, 0xFF, 2]))
    return [p + bytes(64 - len(p)) for p in pkts]


def simulate_bootloader(pkts, flash_size=FLASH_END - FLASH_BASE):
    """Model of the bootloader's parser (0x080005D8 / 0x0800066C). Returns resulting flash image."""
    flash = bytearray(b"\x00" * flash_size)    # unknown old content: zeros so erase gaps would show up
    addr, last = None, None
    for p in pkts:
        assert p[0] == 0x01 and p[1] == 0x0C and len(p) == 64
        seq = (p[3] << 8) | p[4]
        n = p[5] - 2
        if seq == SEQ_FINISH:
            return flash
        if seq == 0:
            addr = FLASH_BASE
            for a in range(APP_MIN, FLASH_BASE + flash_size):
                if not (PROTECTED[0] <= a < PROTECTED[1]):
                    flash[a - FLASH_BASE] = 0xFF
        else:
            assert last is not None and seq == last + 1, "sequence break"
        assert n % 4 == 0 and 0 < n <= 58
        data = bytes(b ^ 0xFF for b in p[6:6 + n])
        for i in range(0, n, 4):
            if APP_MIN <= addr < FLASH_BASE + flash_size and not (PROTECTED[0] <= addr < PROTECTED[1]):
                flash[addr - FLASH_BASE:addr - FLASH_BASE + 4] = data[i:i + 4]
            addr += 4
        last = seq
    raise AssertionError("no finish packet")


def plan(image, base):
    stream = build_stream(image, base)
    pkts = build_packets(stream)
    flash = simulate_bootloader(pkts)
    got = bytes(flash[base - FLASH_BASE:base - FLASH_BASE + len(image)])
    if got != image:
        sys.exit("SELF-CHECK FAILED: simulated flash does not match image")
    if any(flash[0:APP_MIN - FLASH_BASE]):
        sys.exit("SELF-CHECK FAILED: bootloader region touched")
    hdr = HEADER_ADDR - base
    if base != APP_MIN or len(image) < hdr + 8:
        sys.exit("refusing: expected an application image based at 0x08004000 with a boot header")
    sp, rst = struct.unpack_from("<II", image)
    magic, info = struct.unpack_from("<II", image, hdr)
    print("image   : %d bytes @ %08x .. %08x" % (len(image), base, base + len(image)))
    print("packets : %d data + finish" % (len(pkts) - 1))
    print("vectors : SP=%08x reset=%08x" % (sp, rst))
    print("header  : %s" % ("OK 0x5AA57733" if magic == HEADER_MAGIC else "MISSING — bootloader would stay in IAP mode"))
    if not (0x20000000 < sp <= 0x20019800 and APP_MIN <= (rst & ~1) < base + len(image) and rst & 1):
        sys.exit("refusing: vector table looks wrong")
    if magic != HEADER_MAGIC:
        sys.exit("refusing: no bootloader header at 0x08010000")
    offset = info - base
    if offset < 0 or offset + 0x80 > len(image) or struct.unpack_from("<I", image, offset + 0x50)[0] != 0x5AA5FFFF:
        sys.exit("refusing: missing or invalid bootloader info block")
    if b",SI2828HEARGB," not in image[offset:offset + 0x50]:
        sys.exit("refusing: image does not identify the SI2828HEARGB model")
    print("self-check: simulated bootloader reproduces the image exactly; bootloader region untouched")
    return pkts


# ---------------------------------------------------------------- device I/O
def open_boot():
    import hid
    devs = hid.enumerate(VID, PID_BOOT)
    if not devs:
        sys.exit("bootloader not found (2E3C:2F00). Unplug, hold S+G+C, plug in, release, retry.")
    paths = {dev["path"] for dev in devs}
    if len(paths) != 1:
        sys.exit("multiple matching bootloader interfaces found; leave only the target keyboard connected")
    d = hid.device()
    d.open_path(paths.pop())
    return d


def drain(d):
    while d.read(65, 20):
        pass


def flash_device(pkts):
    d = open_boot()
    try:
        drain(d)
        t0 = time.time()
        total = len(pkts) - 1
        for i, p in enumerate(pkts[:-1]):
            if d.write(p) != len(p):
                sys.exit(f"short HID write at packet {i}; re-enter bootloader mode before retrying")
            r = bytes(d.read(65, 20000 if i == 0 else 2000))  # first packet erases ~240 KB
            if len(r) < 3 or r[:2] != bytes([1, 0x0C]):
                sys.exit("\nno/odd reply at packet %d: %s" % (i, r.hex(" ")))
            if r[2] != 0:
                sys.exit("\nbootloader rejected packet %d (status %d)" % (i, r[2]))
            if i % 64 == 0 or i == total - 1:
                print("\r  %4d/%d  %5.1f s" % (i + 1, total, time.time() - t0), end="", flush=True)
        print()
        if d.write(pkts[-1]) != len(pkts[-1]):
            sys.exit("could not send the bootloader finish packet")
        print("All data packets acknowledged and reset requested in %.1f s." % (time.time() - t0))
    finally:
        try:
            d.close()
        except Exception:
            pass


def cmd_info():
    d = open_boot()
    try:
        drain(d)
        d.write(bytes([1, 0x0D]) + bytes(62))
        for _ in range(10):
            r = bytes(d.read(65, 250))
            if r:
                print("reply:", r.hex(" "))
    finally:
        d.close()


def stock_image(out):
    src = os.path.join(ROOT, "vendor", "img", "app_full_0x08004000.bin")
    img = open(src, "rb").read()[:0x08026ED4 - APP_MIN]   # end of stock V3.14.30 image (scatter table)
    open(out, "wb").write(img)
    print("wrote", out, len(img), "bytes")


def download(url, limit):
    request = Request(url, headers={"User-Agent": "win68he-updater"})
    with urlopen(request, timeout=30) as response:
        data = response.read(limit + 1)
    if len(data) > limit:
        sys.exit("download exceeded expected size")
    return data


def release_image(repo, tag):
    if not re.fullmatch(r"[A-Za-z0-9-]+/[A-Za-z0-9_.-]+", repo):
        sys.exit("expected a GitHub repository in OWNER/REPO form")
    endpoint = f"tags/{quote(tag, safe='')}" if tag else "latest"
    release = json.loads(download(f"https://api.github.com/repos/{repo}/releases/{endpoint}", 1024 * 1024))
    asset = next((a for a in release["assets"] if a["name"] == RELEASE_ASSET), None)
    if not asset or not re.fullmatch(r"sha256:[a-f0-9]{64}", asset.get("digest") or ""):
        sys.exit(f"release needs a {RELEASE_ASSET} asset with a GitHub SHA-256 digest")
    tag = release["tag_name"]
    url = f"https://github.com/{repo}/releases/download/{quote(tag, safe='')}/{RELEASE_ASSET}"
    image = download(url, FLASH_END - APP_MIN)
    verify_digest(image, asset["digest"].split(":", 1)[1])
    print(f"Verified GitHub release {repo} {tag}")
    return image


def verify_digest(image, expected):
    if not re.fullmatch(r"[A-Fa-f0-9]{64}", expected) or hashlib.sha256(image).hexdigest() != expected.lower():
        sys.exit("firmware SHA-256 mismatch")


def main():
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("cmd", choices=["plan", "flash", "info", "stock-image", "update"])
    parser.add_argument("path", nargs="?", help="local firmware image or GitHub OWNER/REPO for update")
    parser.add_argument("--base", type=lambda text: int(text, 16), default=APP_MIN)
    parser.add_argument("--tag", help="select a GitHub release tag for update")
    parser.add_argument("--sha256", help="expected SHA-256 for a local image")
    parser.add_argument("--yes", action="store_true", help="erase the application, settings and scripts, then flash")
    args = parser.parse_args()
    if args.cmd == "info":
        cmd_info()
        return
    if not args.path:
        parser.error(f"{args.cmd} requires a path or repository")
    if args.cmd == "stock-image":
        stock_image(args.path)
        return

    if args.cmd == "update" and not Path(args.path).is_file():
        image = release_image(args.path, args.tag)
    else:
        if args.tag:
            parser.error("--tag requires a GitHub repository")
        image = Path(args.path).read_bytes()
    if args.sha256:
        verify_digest(image, args.sha256)
    print(f"sha256  : {hashlib.sha256(image).hexdigest()}")
    packets = plan(image, args.base)
    if args.cmd == "flash" and not args.yes:
        sys.exit("add --yes to actually flash")
    if args.cmd in {"flash", "update"} and args.yes:
        flash_device(packets)
    elif args.cmd == "update":
        print("Preflight passed. Add --yes to erase settings and scripts and install this image.")


if __name__ == "__main__":
    try:
        main()
    except (OSError, URLError, ValueError) as error:
        sys.exit(f"Firmware updater: {error}")
    except ModuleNotFoundError as error:
        if error.name != "hid":
            raise
        sys.exit("Install the USB dependency with python -m pip install hidapi")
