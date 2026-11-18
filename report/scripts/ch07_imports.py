"""Chapter 7: coupling and stability metrics from the import graph.   python3 report/scripts/ch07_imports.py

Outputs (report/data/): ch07-components.csv, ch07-layer-matrix.csv, ch07-service-matrix.csv, ch07-services.csv,
ch07-external.csv, ch07-rules.txt, ch07-summary.json.

Definitions (all MEASURED from the source tree; the unit of "class" is the source file):
  component  = <service>/<layer> (domain, application, adapters-in, adapters-out, entrypoints, contract),
               kernel, platform/<sub>, clients/<name>.  Tests are excluded.
  Ca(C)      = number of distinct files outside C that import at least one file of C.
  Ce(C)      = number of distinct files outside C that files of C import.
  I(C)       = Ce / (Ca + Ce)                       (Martin, instability; 0 stable, 1 unstable)
  A(C)       = abstract exports / all exports, where abstract = `export interface` and `export type`
               (a PROXY: the code has no abstract classes; ports and DTOs are interfaces and type aliases).
  D(C)       = |A + I - 1|                           (distance from the main sequence)
  H(C)       = (R + 1) / N, R = distinct file-to-file imports inside C, N = files of C (relational cohesion).
"""
from __future__ import annotations

import csv
import json
import re
from collections import Counter, defaultdict

import ott_graph as g

OUT = g.ROOT / "report" / "data"
SERVICES = ["ai", "analytics", "chat", "identity", "moderation", "notification", "realtime"]

files, edges, ext, builtin, unresolved = g.build()
_fs = set(files)
n_nonsource = sum(1 for (s, t) in edges if t not in _fs)  # css and config files that a source file imports
edges = {k: v for k, v in edges.items() if k[1] in _fs}
comp = {f: g.component_of(f) for f in files}
by_comp: dict[str, list[str]] = defaultdict(list)
for f, c in comp.items():
    by_comp[c].append(f)

# ---- Ca / Ce / I / H ---------------------------------------------------------------------------------------------
ca_sets: dict[str, set[str]] = defaultdict(set)
ce_sets: dict[str, set[str]] = defaultdict(set)
intra: Counter = Counter()
for (s, t) in edges:
    cs, ct = comp[s], comp[t]
    if cs == ct:
        intra[cs] += 1
    else:
        ce_sets[cs].add(t)
        ca_sets[ct].add(s)

EXPORT_RE = re.compile(r"(?m)^export\s+(?:declare\s+)?(?:default\s+)?(?P<kind>interface|type|const|let|function|async\s+function|class|abstract\s+class|enum)\b")


def abstractness(fs: list[str]) -> tuple[int, int]:
    a = c = 0
    for f in fs:
        txt = (g.ROOT / f).read_text(encoding="utf-8", errors="replace")
        for m in EXPORT_RE.finditer(txt):
            if m.group("kind") in ("interface", "type"):
                a += 1
            else:
                c += 1
    return a, c


rows = []
for c, fs in sorted(by_comp.items()):
    ca, ce = len(ca_sets[c]), len(ce_sets[c])
    i = ce / (ca + ce) if ca + ce else None
    a_n, c_n = abstractness(fs)
    a = a_n / (a_n + c_n) if a_n + c_n else None
    d = abs(a + i - 1) if (a is not None and i is not None) else None
    h = (intra[c] + 1) / len(fs)
    rows.append(dict(component=c, files=len(fs), Ca=ca, Ce=ce, I=i, abstract=a_n, concrete=c_n, A=a, D=d, intra_edges=intra[c], H=h))
with open(OUT / "ch07-components.csv", "w", newline="") as fh:
    w = csv.writer(fh)
    w.writerow(["component", "files", "Ca", "Ce", "I", "abstract_exports", "concrete_exports", "A", "D", "intra_edges", "H"])
    for r in rows:
        w.writerow([r["component"], r["files"], r["Ca"], r["Ce"],
                    "" if r["I"] is None else f"{r['I']:.3f}", r["abstract"], r["concrete"],
                    "" if r["A"] is None else f"{r['A']:.3f}", "" if r["D"] is None else f"{r['D']:.3f}",
                    r["intra_edges"], f"{r['H']:.2f}"])

# ---- layer x layer matrix, summed over the seven services ----------------------------------------------------------
layer_order = ["domain", "application", "adapters-in", "adapters-out", "entrypoints", "contract", "kernel", "platform/http",
               "platform/postgres", "platform/storage", "platform/(root)", "clients/web", "clients/admin", "tools/keepalive"]
mat: Counter = Counter()
for (s, t) in edges:
    mat[(g.layer_of(comp[s]), g.layer_of(comp[t]))] += 1
with open(OUT / "ch07-layer-matrix.csv", "w", newline="") as fh:
    w = csv.writer(fh)
    w.writerow(["from_layer"] + layer_order)
    for a in layer_order:
        w.writerow([a] + [mat[(a, b)] for b in layer_order])

# ---- service x service matrix (what a service imports from another) -------------------------------------------------
svc_edges: Counter = Counter()  # (from_service_or_client, to_service, 'contract'|'internal'|'db') -> file edges
svc_files_ce: dict[str, dict[str, set[str]]] = defaultdict(lambda: defaultdict(set))
for (s, t) in edges:
    ss = g.service_of(s)
    ts = g.service_of(t)
    src = ss or comp[s].split("/")[0] + "/" + (comp[s].split("/")[1] if "/" in comp[s] else "")
    if ts and src != ts:
        part = "contract" if t.split("/")[2] == "contract" else "internal"
        svc_edges[(src, ts, part)] += 1
        svc_files_ce[src][ts].add(t)
with open(OUT / "ch07-service-matrix.csv", "w", newline="") as fh:
    w = csv.writer(fh)
    w.writerow(["from", "to_service", "part", "file_edges"])
    for (a, b, p), n in sorted(svc_edges.items()):
        w.writerow([a, b, p, n])

# ---- service-level Ca/Ce/I -------------------------------------------------------------------------------------------
svc_rows = []
for s in SERVICES:
    out_to = {b for (a, b, _p) in svc_edges if a == s}
    in_from = {a for (a, b, _p) in svc_edges if b == s}
    in_services = {a for a in in_from if a in SERVICES}
    in_clients = {a for a in in_from if a not in SERVICES}
    fs = [f for f in files if g.service_of(f) == s]
    internal_fs = [f for f in fs if f.split("/")[2] == "internal"]
    # contract files imported by others, as a share of the contract files that exist
    cfiles = [f for f in fs if f.split("/")[2] == "contract"]
    used = {t for (x, t) in edges if t in cfiles and g.service_of(x) != s}
    ce_s, ca_s = len(out_to), len(in_services) + len(in_clients)
    svc_rows.append(dict(service=s, files=len(fs), internal_files=len(internal_fs), contract_files=len(cfiles),
                         contract_files_used_outside=len(used), Ce_services=ce_s, Ca_services=len(in_services),
                         Ca_clients=len(in_clients), imports_to_services=sorted(out_to), imported_by=sorted(in_from)))
with open(OUT / "ch07-services.csv", "w", newline="") as fh:
    w = csv.writer(fh)
    w.writerow(["service", "source_files", "internal_files", "contract_files", "contract_files_used_outside",
                "Ce_services", "Ca_services", "Ca_clients", "imports_from_services", "imported_by"])
    for r in svc_rows:
        w.writerow([r["service"], r["files"], r["internal_files"], r["contract_files"], r["contract_files_used_outside"],
                    r["Ce_services"], r["Ca_services"], r["Ca_clients"], " ".join(r["imports_to_services"]), " ".join(r["imported_by"])])

# ---- external packages per component group ----------------------------------------------------------------------------
ext_rows = []
for pkg, fs in sorted(ext.items()):
    layers = Counter(g.layer_of(comp[f]) for f in fs)
    ext_rows.append((pkg, len(fs), "; ".join(f"{k}:{v}" for k, v in sorted(layers.items()))))
with open(OUT / "ch07-external.csv", "w", newline="") as fh:
    w = csv.writer(fh)
    w.writerow(["package", "importing_files", "by_layer"])
    w.writerows(ext_rows)

# ---- Node built-in modules by layer (domain and application may use them under rule 1)
with open(OUT / "ch07-builtin.csv", "w", newline="") as fh:
    w = csv.writer(fh)
    w.writerow(["module", "importing_files", "by_layer"])
    for mod, fs in sorted(builtin.items()):
        w.writerow([mod, len(fs), "; ".join(f"{k}:{v}" for k, v in sorted(Counter(g.layer_of(comp[f]) for f in fs if f in comp).items()))])

# ---- the architecture rules, re-checked independently of dependency-cruiser ---------------------------------------------
viol = defaultdict(list)
for (s, t) in edges:
    cs, ct = comp[s], comp[t]
    ss, ts = g.service_of(s), g.service_of(t)
    if cs.endswith("/domain") and not (ct == cs or ct == "kernel"):
        viol["rule-1 domain imports only itself and kernel"].append((s, t))
    if cs.endswith("/application") and ct.endswith(("/adapters-in", "/adapters-out")):
        viol["rule-2 application never imports adapters"].append((s, t))
    if cs.endswith(("/adapters-in", "/adapters-out")) and ct.endswith(("/adapters-in", "/adapters-out")) and ss == ts:
        # sibling adapter groups = different first folder under inbound/outbound
        sp, tp = s.split("/"), t.split("/")
        if sp[4:6] != tp[4:6]:
            viol["rule-3 adapters never import each other"].append((s, t))
    if ss and ts and ss != ts and t.split("/")[2] == "internal":
        viol["rule-4 no service reaches into another's internal/"].append((s, t))
    if cs.startswith("clients/") and ts and t.split("/")[2] == "internal":
        viol["rule-4b clients never reach service internal/"].append((s, t))
    if (cs.endswith(("/domain", "/application"))) and ct.startswith("platform/"):
        viol["rule-5 domain/application never import platform"].append((s, t))
aws_bad = [(pkg, f) for pkg, fs in ext.items() if pkg.startswith("@aws-sdk") or pkg == "@types/aws-lambda"
           for f in fs if comp[f].endswith(("/domain", "/application", "/adapters-in"))]
if aws_bad:
    viol["rule-6 AWS SDK only in adapters-out and entrypoints"] = aws_bad
rule_names = ["rule-1 domain imports only itself and kernel", "rule-2 application never imports adapters",
              "rule-3 adapters never import each other", "rule-4 no service reaches into another's internal/",
              "rule-4b clients never reach service internal/", "rule-5 domain/application never import platform",
              "rule-6 AWS SDK only in adapters-out and entrypoints"]
lines = [f"code commit {g.git_head()}; {len(files)} source files, {len(edges)} internal file edges, tests excluded"]
for r in rule_names:
    lines.append(f"{r}: {len(viol.get(r, []))} violations")
# cycles between components (a component-level cycle is a smell even if no file cycle exists)
cg: dict[str, set[str]] = defaultdict(set)
for (s, t) in edges:
    if comp[s] != comp[t]:
        cg[comp[s]].add(comp[t])
def has_path(a: str, b: str, seen: set[str]) -> bool:
    if a == b:
        return True
    for n in cg.get(a, ()):  # noqa: B007
        if n not in seen:
            seen.add(n)
            if has_path(n, b, seen):
                return True
    return False
two_cycles = sorted({tuple(sorted((a, b))) for a in cg for b in cg[a] if a != b and has_path(b, a, set())})
lines.append(f"component pairs that are mutually reachable (component-level cycles): {len(two_cycles)}")
for a, b in two_cycles[:30]:
    lines.append(f"  {a} <-> {b}")
(OUT / "ch07-rules.txt").write_text("\n".join(lines) + "\n")

# ---- summary -------------------------------------------------------------------------------------------------------------
type_only = sum(1 for e in edges.values() if e["type_only"])
summary = dict(non_source_edges_dropped=n_nonsource, code_commit=g.git_head(), source_files=len(files), internal_edges=len(edges), type_only_edges=type_only,
               unresolved=len(unresolved), external_packages=len(ext), components=len(by_comp),
               per_service_files={s: sum(1 for f in files if g.service_of(f) == s) for s in SERVICES},
               kernel_files=len(by_comp["kernel"]),
               platform_files=sum(len(v) for k, v in by_comp.items() if k.startswith("platform")),
               client_files={k: len(v) for k, v in by_comp.items() if k.startswith("clients/")},
               rule_violations={r: len(viol.get(r, [])) for r in rule_names}, component_cycles=len(two_cycles))
(OUT / "ch07-summary.json").write_text(json.dumps(summary, indent=1))
print("\n".join(lines))
print(json.dumps(summary, indent=1)[:1500])
