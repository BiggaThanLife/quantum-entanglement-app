"""Build the game's offline lookup tables from Rebrickable's free data downloads.

    python3 tools/build_rebrickable_data.py <folder with the .csv.gz files>

Download elements.csv.gz, parts.csv.gz, colors.csv.gz and sets.csv.gz from
https://rebrickable.com/downloads/ first. Writes:

  assets/rb/elements.json  {"p": [[part_num, name], ...], "e": {element_id: [part index, colour id]}}
  assets/rb/colors.json    [[id, name, "rrggbb"], ...]
  assets/rb/sets.json      {set_num: [name, year, num_parts]}

With these, a manual's parts list turns into pieces with no internet and no API key.
"""
import csv
import gzip
import io
import json
import os
import sys

src = sys.argv[1]
out = os.path.join(os.path.dirname(__file__), "..", "assets", "rb")
os.makedirs(out, exist_ok=True)


def rows(name):
    with gzip.open(os.path.join(src, name + ".csv.gz"), "rt", encoding="utf-8") as f:
        yield from csv.DictReader(f)


names = {r["part_num"]: r["name"] for r in rows("parts")}
parts, index, elements = [], {}, {}
for r in rows("elements"):
    p = r["part_num"]
    if p not in index:
        index[p] = len(parts)
        parts.append([p, names.get(p, p)])
    elements[r["element_id"]] = [index[p], int(r["color_id"])]
colors = [[int(r["id"]), r["name"], r["rgb"]] for r in rows("colors") if int(r["id"]) >= 0]
sets = {r["set_num"]: [r["name"], int(r["year"]), int(r["num_parts"])] for r in rows("sets")}


def dump(name, data):
    path = os.path.join(out, name)
    with open(path, "w") as f:
        json.dump(data, f, separators=(",", ":"), ensure_ascii=False)
    print(f"{name}: {os.path.getsize(path) / 1e6:.1f} MB")


dump("elements.json", {"p": parts, "e": elements})
dump("colors.json", colors)
dump("sets.json", sets)
print(f"{len(elements)} elements, {len(parts)} parts, {len(colors)} colours, {len(sets)} sets")
