"""Cross-check the import graph of ott_graph.py against dependency-cruiser (chapter 7, 'method and limits').

Usage:  OTT_DEPCRUISE_ROOT=/path/to/a/checkout/with/node_modules python3 report/scripts/ch07_crosscheck.py
Needs `make install` once in that checkout (the report worktree has no node_modules). Writes
report/data/ch07-crosscheck.txt and report/data/ch07-depcruise-folders.csv (folder metrics as depcruise defines them).
"""
from __future__ import annotations

import csv
import json
import os
import subprocess
import sys
from pathlib import Path

import ott_graph as g

DC_ROOT = Path(os.environ.get("OTT_DEPCRUISE_ROOT", g.ROOT))
OUT = g.ROOT / "report" / "data"
bin_ = DC_ROOT / "node_modules" / ".bin" / "depcruise"
if not bin_.exists():
    sys.exit(f"depcruise not found at {bin_}; set OTT_DEPCRUISE_ROOT to a checkout where `make install` ran")
raw = subprocess.run(
    [str(bin_), "--config", ".dependency-cruiser.cjs", "--metrics", "--output-type", "json",
     "kernel", "platform", "services", "clients", "tools/keepalive"],
    cwd=DC_ROOT, capture_output=True, text=True, check=False,
).stdout
d = json.loads(raw)
mods = d["modules"]
internal = {m["source"] for m in mods if not m["source"].startswith("node_modules") and not m.get("coreModule") and not m.get("couldNotResolve")}
dc_edges = {(m["source"], dep["resolved"]) for m in mods if m["source"] in internal for dep in m["dependencies"] if dep["resolved"] in internal}
files, edges, ext, builtin, unresolved = g.build()
mine = set(edges)
s = d["summary"]
lines = [
    f"code commit: {g.git_head()}",
    f"dependency-cruiser: {len(internal)} internal modules, {len(dc_edges)} internal edges, errors={s['error']}, warnings={s['warn']}",
    f"ott_graph.py      : {len(files)} source files (tests excluded), {len(mine)} internal edges, unresolved imports={len(unresolved)}",
    f"edges in both: {len(dc_edges & mine)}; only in depcruise: {len(dc_edges - mine)}; only in ott_graph: {len(mine - dc_edges)}",
]
for e in sorted(dc_edges - mine):
    lines.append(f"  only depcruise: {e[0]} -> {e[1]}")
for e in sorted(mine - dc_edges):
    lines.append(f"  only ott_graph: {e[0]} -> {e[1]}")
(OUT / "ch07-crosscheck.txt").write_text("\n".join(lines) + "\n")
print("\n".join(lines))
with open(OUT / "ch07-depcruise-folders.csv", "w", newline="") as fh:
    w = csv.writer(fh)
    w.writerow(["folder", "modules", "Ca", "Ce", "instability"])
    for f in d["folders"]:
        if f["name"].startswith("node_modules"):
            continue
        w.writerow([f["name"], f.get("moduleCount", ""), f.get("afferentCouplings", ""), f.get("efferentCouplings", ""), round(f.get("instability", 0), 3)])
