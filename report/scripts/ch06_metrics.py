"""Chapter 6: size and port-breadth of the use cases.   python3 report/scripts/ch06_metrics.py
For every production file in services/<svc>/internal/application (ports.ts and index.ts excluded) it counts lines and the number of
distinct interfaces declared in the same service's ports.ts that the file imports. MEASURED from the source text.
Limit: an import list is read by regular expression; a port used through a re-export would be missed. Lines include comments,
which in this code base are long (see send-message.ts), so line counts overstate logic.
Output: report/data/ch06-usecases.csv, ch06-layer-lines.csv and ch06-summary.txt."""
from __future__ import annotations

import csv
import re
import statistics as st
from collections import defaultdict

import ott_graph as g

R = g.ROOT
OUT = R / "report" / "data"
SERVICES = ["ai", "analytics", "chat", "identity", "moderation", "notification", "realtime"]
rows = []
for svc in SERVICES:
    names = set(re.findall(r"export interface (\w+)", (R / f"services/{svc}/internal/application/ports.ts").read_text()))
    for f in sorted((R / f"services/{svc}/internal/application").glob("*.ts")):
        if f.name in ("ports.ts", "index.ts"):
            continue
        t = f.read_text()
        used = set()
        for m in re.finditer(r"import\s+(?:type\s+)?\{([^}]*)\}\s+from\s+'[^']*ports\.js'", t, re.S):
            for n in m.group(1).split(","):
                n = n.strip().replace("type ", "").split(" as ")[0].strip()
                if n in names:
                    used.add(n)
        rows.append((svc, f.name, len(t.splitlines()), len(used)))
with open(OUT / "ch06-usecases.csv", "w", newline="") as fh:
    w = csv.writer(fh)
    w.writerow(["service", "file", "lines", "ports_imported"])
    w.writerows(rows)
# lines per layer over all production source files
layer_lines = defaultdict(list)
for f in g.list_sources(R):
    if f.startswith("services/"):
        layer_lines[g.layer_of(g.component_of(f))].append(len((R / f).read_text().splitlines()))
with open(OUT / "ch06-layer-lines.csv", "w", newline="") as fh:
    w = csv.writer(fh)
    w.writerow(["layer", "files", "median_lines", "max_lines", "total_lines"])
    for k, v in sorted(layer_lines.items()):
        w.writerow([k, len(v), st.median(v), max(v), sum(v)])
uc = [r for r in rows if r[3] > 0]
big = sorted(rows, key=lambda r: -r[2])[:3]
lines = [f"code commit {g.git_head()}",
         f"application files with at least one port import: {len(uc)} of {len(rows)}",
         f"ports imported per use case: mean {st.mean(r[3] for r in uc):.2f}, median {st.median(r[3] for r in uc)}, max {max(r[3] for r in uc)} ({max(uc, key=lambda r: r[3])[0]}/{max(uc, key=lambda r: r[3])[1]})",
         f"use cases importing exactly 1 port: {sum(1 for r in uc if r[3] == 1)}; 2 or 3: {sum(1 for r in uc if r[3] in (2, 3))}; 4 or more: {sum(1 for r in uc if r[3] >= 4)}",
         f"application file lines: median {st.median(r[2] for r in rows)}, largest: " + "; ".join(f"{r[0]}/{r[1]} {r[2]}" for r in big)]
(OUT / "ch06-summary.txt").write_text("\n".join(lines) + "\n")
print("\n".join(lines))
for k, v in sorted(layer_lines.items()):
    print(k, len(v), st.median(v), max(v))
