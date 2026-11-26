"""Deobfuscate obfuscator.io (base64 string-array) JS. Usage: python deob.py in.js out.js"""
import re, sys, math
from urllib.parse import unquote

src = open(sys.argv[1], encoding="utf-8").read()
ALPHA = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789+/="

def b64(s):
    out = bytearray(); bc = 0; buf = 0
    for ch in s:
        i = ALPHA.find(ch)
        if i < 0 or i == 64:
            continue
        buf = buf * 64 + i if bc % 4 else i
        bc += 1
        if (bc - 1) % 4:
            out.append(0xFF & (buf >> ((-2 * bc) & 6)))
    try:
        return unquote("".join("%%%02x" % b for b in out), errors="strict")
    except Exception:
        return out.decode("latin-1")

# string array function
m = re.search(r"function (_0x[0-9a-f]+)\(\)\{const _0x[0-9a-f]+=(\[.*?\]);", src)
arr_name = m.group(1)
arr = re.findall(r"'((?:[^'\\]|\\.)*)'", m.group(2))
# decoder
dm = re.search(r"function (_0x[0-9a-f]+)\(_0x[0-9a-f]+,_0x[0-9a-f]+\)\{const _0x[0-9a-f]+=" + arr_name + r"\(\);return \1=function\(_0x[0-9a-f]+,_0x[0-9a-f]+\)\{_0x[0-9a-f]+=_0x[0-9a-f]+-(0x[0-9a-f]+);", src)
dec_name, offset = dm.group(1), int(dm.group(2), 16)
# rotation
rm = re.search(r"const (_0x[0-9a-f]+)=(.*?);if\(\1===_0x[0-9a-f]+\)break;.*?\}\}\}\(" + arr_name + r",(0x[0-9a-f]+)\)\)", src)
expr, target = rm.group(2), int(rm.group(3), 16)

def get(i):
    return b64(arr[i - offset])

def jsparseint(s):
    mm = re.match(r"\s*([+-]?\d+)", s)
    return int(mm.group(1)) if mm else float("nan")

pyexpr = re.sub(r"parseInt\(_0x[0-9a-f]+\((0x[0-9a-f]+)\)\)", r"P(\1)", expr)
for _ in range(len(arr) + 1):
    try:
        v = eval(pyexpr, {"P": lambda i: jsparseint(get(i))})
        if v == target:
            break
    except Exception:
        pass
    arr.append(arr.pop(0))
else:
    sys.exit("rotation not found")

def rep(mo):
    i = int(mo.group(1), 16)
    if 0 <= i - offset < len(arr):
        s = get(i)
        return "'" + s.replace("\\", "\\\\").replace("'", "\\'").replace("\n", "\\n") + "'"
    return mo.group(0)

out = re.sub(r"_0x[0-9a-f]+\((0x[0-9a-f]+)\)", rep, src)
out = re.sub(r"\[('[A-Za-z_$][\w$]*')\]", lambda mo: "." + mo.group(1)[1:-1], out)
out = re.sub(r"0x([0-9a-f]+)", lambda mo: str(int(mo.group(1), 16)) if len(mo.group(1)) <= 2 else mo.group(0), out)
out = out.replace(";", ";\n").replace("{", "{\n")
open(sys.argv[2], "w", encoding="utf-8").write(out)
print("ok", sys.argv[1], len(arr), "strings")
