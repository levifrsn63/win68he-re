"""Generate docs/layout.json: physical WIN68 HE layout (68 keys) in key units, in logical-index order.

Geometry comes from the stock configurator's key list (x/y/width in px, 38 px pitch, 3 px gap),
i.e. how Aula draws this exact board. Each entry: i (firmware key index = LED index),
index (stock logical 6x22 index), name, label, x, y, w (key units).

Usage: gen_layout.py docs/sensor_map.csv vendor/web/config/keys/SI2828HEARGB.json docs/layout.json
"""
import csv, json, sys

PITCH, GAP, X0, Y0 = 38.0, 3.0, 10.0, 15.0
LABEL = {"1!": "1", "2@": "2", "3#": "3", "4$": "4", "5%": "5", "6^": "6", "7&": "7", "8*": "8",
         "9(": "9", "0)": "0", "-_": "-", "=+": "=", "Back": "Bksp", "[{": "[", "]}": "]",
         "\\|": "\\", ";:": ";", "\" '": "'", ",<": ",", ".>": ".", "/?": "/",
         "L-Shift": "Shift", "R-Shift": "Shift", "L-Ctrl": "Ctrl", "R-Ctrl": "Ctrl", "L-Win": "Win",
         "L-Alt": "Alt", "R-Alt": "Alt", "Left": "←", "Right": "→", "Up": "↑", "Down": "↓"}

rows = [r for r in csv.DictReader(open(sys.argv[1])) if r["logical_index"] and not r["key"].startswith("?")]
rows.sort(key=lambda r: int(r["logical_index"]))
geo = {int(k["index"]): k for k in json.load(open(sys.argv[2], encoding="utf-8"))["keys"]}

keys = []
for r in rows:
    idx = int(r["logical_index"])
    g = geo[idx]
    keys.append({
        "i": len(keys), "index": idx, "name": r["key"], "label": LABEL.get(r["key"], r["key"]),
        "x": round((float(g["x"]) - X0) / PITCH, 3),
        "y": round((float(g["y"]) - Y0) / PITCH, 3),
        "w": round((float(g["width"]) + GAP) / PITCH, 3),
        "hid": 0x100 if g["name"] == "Fn" else int(g["hidCode"], 16),
    })

ends = {}
for k in keys:
    ends[k["y"]] = round(k["x"] + k["w"], 2)
assert len(keys) == 68, len(keys)
json.dump({"units": [max(ends.values()), max(k["y"] for k in keys) + 1], "keys": keys},
          open(sys.argv[3], "w", encoding="utf-8"), indent=1, ensure_ascii=False)
print("ok", len(keys), "keys; row right edges", ends)
