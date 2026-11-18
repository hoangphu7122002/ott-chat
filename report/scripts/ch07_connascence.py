"""Chapter 7: connascence evidence, counted from the source tree.   python3 report/scripts/ch07_connascence.py
Run ch07_ast.mjs first (it writes ch07-params.csv). Writes report/data/ch07-connascence.csv and ch07-connascence.txt.

What is MEASURED here: counts of imports, string literals, parameters and duplicated function bodies, each with file
references. What is JUDGED (not measured): which form of connascence a count stands for and how strong it is; the
classification follows Page-Jones / Richards and Ford (name < type < meaning < position < algorithm for the static
forms; execution, timing, value, identity for the dynamic ones).
"""
from __future__ import annotations

import csv
import re
from collections import Counter, defaultdict

import ott_graph as g

OUT = g.ROOT / "report" / "data"
R = g.ROOT
files, edges, ext, builtin, unresolved = g.build()
all_files = files
lines: list[str] = [f"code commit {g.git_head()}"]
rows: list[list] = []  # id, form, scope, count, evidence


def read(p: str) -> str:
    return (R / p).read_text(encoding="utf-8", errors="replace")


# ---- A. name / type: what crosses a service boundary is a type or a name -------------------------------------------------
cross = [(s, t, e) for (s, t), e in edges.items() if g.service_of(s) and g.service_of(t) and g.service_of(s) != g.service_of(t)]
cross_clients = [(s, t, e) for (s, t), e in edges.items() if s.startswith("clients/") and g.service_of(t)]
for label, es in (("service to service", cross), ("client to service", cross_clients)):
    n = len(es)
    tonly = sum(1 for _s, _t, e in es if e["type_only"])
    lines.append(f"A. {label}: {n} file edges, all into contract/ = {sum(1 for _s, t, _e in es if t.split('/')[2] == 'contract')}, type-only imports = {tonly}, runtime imports = {n - tonly}")
    rows.append([f"A-{label}", "type/name", label, n, f"{tonly} type-only, {n - tonly} runtime (a constant or function crosses the boundary)"])
runtime_cross = [(s, t) for s, t, e in cross if not e["type_only"]]
for s, t in sorted(runtime_cross):
    lines.append(f"   runtime cross-service import: {s} -> {t}")
rows.append(["A-runtime-list", "value (static)", "service to service", len(runtime_cross), "; ".join(f"{s} -> {t}" for s, t in sorted(runtime_cross))])

# ---- B. meaning: the event type string --------------------------------------------------------------------------------------
events = {"MessageSent": "chat", "ReactionAdded": "chat", "ReactionRemoved": "chat", "ConversationChanged": "chat",
          "ProfileChanged": "identity", "AdminChanged": "identity", "BlockChanged": "identity"}
tot_files: set[str] = set()
for ev, owner in events.items():
    pat = re.compile(r"""['"]%s['"]""" % ev)
    hits = [f for f in all_files if pat.search(read(f)) and not (g.service_of(f) == owner and f.split("/")[2] == "contract")]
    other = [f for f in hits if g.service_of(f) != owner]
    tot_files.update(other)
    lines.append(f"B. literal '{ev}' (owner {owner}): {len(hits)} files outside its contract file, {len(other)} in other services: " + ", ".join(sorted(other)))
    rows.append([f"B-{ev}", "meaning", f"{owner} event read by others", len(other), ", ".join(sorted(other))])
lines.append(f"B. total: {len(tot_files)} distinct files in consuming services spell an event type as a string literal")

# ---- C. algorithm: the email rule -----------------------------------------------------------------------------------------------
def func_body(path: str, name: str) -> str | None:
    t = read(path)
    m = re.search(r"(?:export\s+)?(?:const\s+%s\s*=\s*\([^)]*\)\s*(?::\s*\w+)?\s*=>|function\s+%s\s*\([^)]*\)\s*(?::\s*\w+)?)\s*\{" % (name, name), t)
    if not m:
        return None
    i, depth = m.end() - 1, 0
    for j in range(i, len(t)):
        depth += t[j] == "{"
        depth -= t[j] == "}"
        if depth == 0:
            return re.sub(r"\s+", " ", t[i:j + 1]).strip()
    return None

email_copies = {"services/identity/internal/domain/email.ts": "isValidEmail", "clients/web/src/modules/auth/model/rules.ts": "isValidEmail"}
bodies = {p: func_body(p, n) for p, n in email_copies.items()}
admin = read("clients/admin/src/modules/auth/model/access.ts")
m = re.search(r"function\s+(\w*[Ee]mail\w*)\s*\(", admin) or re.search(r"const\s+(\w*[Ee]mail\w*)\s*=\s*\(", admin)
if m:
    bodies["clients/admin/src/modules/auth/model/access.ts"] = func_body("clients/admin/src/modules/auth/model/access.ts", m.group(1))
for p, b in bodies.items():
    lines.append(f"C. email rule in {p}: {'body not found' if b is None else str(len(b)) + ' characters (whitespace-normalised)'}")
vals = [b for b in bodies.values() if b]
same = len(vals) == len(bodies) and len(set(vals)) == 1
lines.append(f"C. the bodies of the {len(vals)} copies found are {'IDENTICAL' if same else 'not identical'} after whitespace normalisation")
rows.append(["C-email", "algorithm", "identity domain, web client, admin client", len(bodies), ("identical bodies; " if same else "bodies differ; ") + "; ".join(bodies)])

# ---- D. meaning/value: the service-token header name ------------------------------------------------------------------------------
tok_lit = [f for f in all_files if re.search(r"""['"]x-ott-service-token['"]""", read(f), re.I)]
tok_const = [f for f in all_files if "SERVICE_TOKEN_HEADER" in read(f)]
lines.append(f"D. literal 'x-ott-service-token' in {len(tok_lit)} files: {', '.join(tok_lit)}; SERVICE_TOKEN_HEADER constant used in {len(tok_const)} files: {', '.join(tok_const)}")
rows.append(["D-token-header", "meaning/value", "platform/http, chat, moderation", len(tok_lit), "literal in " + ", ".join(tok_lit) + "; constant in " + ", ".join(tok_const)])

# ---- E. identity: consumer handler names (key of the idempotency ledger) ----------------------------------------------------------
hn = []
for f in all_files:
    for mm in re.finditer(r"export const (HANDLER(?:_NAME)?)\s*=\s*'([^']+)'", read(f)):
        hn.append((f, mm.group(2)))
lines.append("E. idempotency handler names: " + "; ".join(f"{v} ({f})" for f, v in hn))
rows.append(["E-handler-names", "meaning/identity", "processed_events (event_id, handler)", len(hn), "; ".join(f"{v} in {f}" for f, v in hn)])
mod = [f for f in all_files if g.service_of(f) == "moderation" and "processed" in read(f).lower()]
lines.append(f"E. moderation files mentioning processed events: {mod}")

# ---- F. position: parameter counts (from ch07_ast.mjs) -----------------------------------------------------------------------------------
pr = list(csv.DictReader(open(OUT / "ch07-params.csv")))
cnt = Counter(int(x["params"]) for x in pr)
tot = len(pr)
ge = lambda k: sum(v for p, v in cnt.items() if p >= k)  # noqa: E731
lines.append(f"F. {tot} function-like nodes: " + ", ".join(f"{p} params: {cnt[p]}" for p in sorted(cnt)))
lines.append(f"F. with >=4 parameters: {ge(4)}; >=5: {ge(5)}; >=6: {ge(6)}")
top = sorted(pr, key=lambda x: (-int(x["params"]), x["file"]))[:8]
for x in top:
    lines.append(f"   {x['params']} params ({x['string_params']} typed string): {x['name']} at {x['file']}:{x['line']}")
rows.append(["F-positional", "position", "all production function-like nodes", ge(5),
             f"{tot} nodes; {ge(4)} with >=4 and {ge(5)} with >=5 parameters; widest: " + "; ".join(f"{x['name']} {x['params']} at {x['file']}:{x['line']}" for x in top[:4])])

# ---- G. value: constants that cross a boundary by import (good form) ------------------------------------------------------------------
avatar = [f for f in all_files if "AVATAR_MAX_BYTES" in read(f)]
lines.append(f"G. AVATAR_MAX_BYTES appears in {len(avatar)} files: {', '.join(avatar)}")
rows.append(["G-avatar-max", "value", "chat contract, identity, clients", len(avatar), ", ".join(avatar)])

# ---- H. name: SQL columns against the hand-written Drizzle schema -------------------------------------------------------------------------
sch = sorted(p for p in all_files if p.endswith("adapters/outbound/store/schema.ts"))
gt = sorted(str(p.relative_to(R)) for p in (R / "services").glob("*/tests/integration/schema.test.ts"))
lines.append(f"H. hand-written schema.ts files: {len(sch)}; schema.test.ts guards: {len(gt)}")
rows.append(["H-schema", "name (SQL vs TS)", "migrations vs schema.ts", len(sch), f"{len(gt)} schema.test.ts guards: " + ", ".join(gt)])

# ---- I. Cycle at service level (contract graph) ---------------------------------------------------------------------------------------------
sv: dict[str, set[str]] = defaultdict(set)
for s, t, _e in cross:
    sv[g.service_of(s)].add(g.service_of(t))
pairs = sorted({tuple(sorted((a, b))) for a in sv for b in sv[a] if a in sv.get(b, set())})
lines.append(f"I. service pairs that import each other's contract/: {pairs}")
rows.append(["I-contract-cycle", "name/type (cycle)", "service contracts", len(pairs), "; ".join(f"{a} <-> {b}" for a, b in pairs)])

(OUT / "ch07-connascence.txt").write_text("\n".join(lines) + "\n")
with open(OUT / "ch07-connascence.csv", "w", newline="") as fh:
    w = csv.writer(fh)
    w.writerow(["id", "form", "scope", "count", "evidence"])
    w.writerows(rows)
print("\n".join(lines))
