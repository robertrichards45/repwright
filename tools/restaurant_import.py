#!/usr/bin/env python3
"""Add or replace one restaurant chain in public/restaurants.js from a CSV of its OFFICIAL published nutrition.

Usage: python3 tools/restaurant_import.py chain.csv
CSV header (first line), then one row per menu item:
  chain_id,chain_name,aliases,source_url,retrieved
  mcdonalds,McDonald's,mcdonalds|mcd|mickey ds,https://www.mcdonalds.com/us/en-us/full-menu.html,2026-12-19
  (blank line)
  item,category,serving,cal,fat,carbs,protein,sodium,fiber,sugar,flags
  Big Mac,Burgers,1 sandwich,580,34,45,25,1060,3,7,m
flags: m = contains meat or fish, v = meatless (from the menu description), add s for sharing sizes.
Every row is checked: numbers present and non-negative, fat*9 + carbs*4 + protein*4 within 15% (or 30 kcal) of
calories, flags valid. Nothing is written unless every row passes. Never enter values from third-party sites."""
import csv, json, re, sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
TARGET = ROOT / "public" / "restaurants.js"

def fail(msg):
    sys.exit("restaurant_import: " + msg)

def main(path):
    lines = Path(path).read_text(encoding="utf-8").splitlines()
    try: split = lines.index("")
    except ValueError: fail("put a blank line between the chain header and the item rows")
    head = list(csv.DictReader(lines[:split]))
    if len(head) != 1: fail("exactly one chain header row is required")
    h = head[0]
    if not re.fullmatch(r"[a-z0-9-]{2,40}", h["chain_id"]): fail("chain_id: lowercase letters, digits and dashes")
    if not re.fullmatch(r"https://[^\s\"]+", h["source_url"]): fail("source_url must be the chain's own https page")
    if not re.fullmatch(r"\d{4}-\d{2}-\d{2}", h["retrieved"]): fail("retrieved must be YYYY-MM-DD")
    rows, problems = [], []
    for n, r in enumerate(csv.DictReader(lines[split + 1:]), start=1):
        try:
            nums = [float(r[k]) for k in ("cal", "fat", "carbs", "protein", "sodium", "fiber", "sugar")]
        except (KeyError, ValueError):
            problems.append(f"row {n} ({r.get('item')}): every number is required"); continue
        if any(v < 0 for v in nums): problems.append(f"row {n}: negative value")
        cal, fat, carbs, protein = nums[:4]
        macro = fat * 9 + carbs * 4 + protein * 4
        if abs(macro - cal) > max(30, cal * .15): problems.append(f"row {n} ({r['item']}): macros give {macro:.0f} kcal, label says {cal:.0f}")
        if not re.fullmatch(r"[mv]s?", r.get("flags", "")): problems.append(f"row {n}: flags must be m, v, ms or vs")
        clean = [int(v) if v == int(v) else v for v in nums]
        rows.append([r["item"].strip(), r["category"].strip(), r["serving"].strip(), *clean, r["flags"]])
    if problems: fail("not written:\n  " + "\n  ".join(problems))
    if not rows: fail("no item rows")
    aliases = [a.strip().lower() for a in h["aliases"].split("|") if a.strip()]
    block = (f'    {{id:{json.dumps(h["chain_id"])}, name:{json.dumps(h["chain_name"])}, aliases:{json.dumps(aliases)},\n'
             f'      source:{json.dumps(h["source_url"])}, retrieved:{json.dumps(h["retrieved"])}, items:[\n'
             + "".join(f"      {json.dumps(row, ensure_ascii=False)},\n" for row in rows) + "    ]},\n")
    src = TARGET.read_text(encoding="utf-8")
    start = src.index("  const CHAINS = [\n") + len("  const CHAINS = [\n")
    end = src.index("  ];\n", start)
    body = src[start:end]
    existing = re.search(r'    \{id:"' + re.escape(h["chain_id"]) + r'".*?\n    \]\},\n', body, re.S)
    body = body.replace(existing.group(0), block) if existing else body + block
    src = src[:start] + body + src[end:]
    pending = re.search(r"const PENDING = \[(.*?)\];", src, re.S)
    names = [n for n in json.loads("[" + pending.group(1).replace("\n", " ") + "]") if n.lower().replace("'", "") != h["chain_name"].lower().replace("'", "")]
    src = src[:pending.start(1)] + ",".join(json.dumps(n) for n in names) + src[pending.end(1):]
    TARGET.write_text(src, encoding="utf-8")
    print(f"{h['chain_name']}: {len(rows)} items written to public/restaurants.js (source {h['source_url']}, read {h['retrieved']})")

if __name__ == "__main__":
    if len(sys.argv) != 2: fail("usage: restaurant_import.py chain.csv")
    main(sys.argv[1])
