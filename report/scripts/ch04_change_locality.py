"""Chapter 4: how local is a change?   python3 report/scripts/ch04_change_locality.py
For every non-merge commit reachable from origin/main (restricted to commits that touch code: services/, clients/, platform/, kernel/),
count the distinct top-level code areas touched. MEASURED from git history; the commit subjects are not read.
Output: report/data/ch04-change-locality.csv and ch04-change-locality.txt.
Limit: a commit is not a feature; a feature may span several commits, and a squash merge hides how the work was split."""
from __future__ import annotations

import csv
import subprocess
from collections import Counter

import ott_graph as g

ROOT = g.ROOT
rev = "origin/main" if subprocess.run(["git", "-C", str(ROOT), "rev-parse", "--verify", "-q", "origin/main"], capture_output=True).returncode == 0 else "HEAD"  # the local main ref can lag behind origin
log = subprocess.check_output(["git", "-C", str(ROOT), "log", rev, "--no-merges", "--name-only", "--format=@@%h"], text=True)
SERVICES = {"ai", "analytics", "chat", "identity", "media", "moderation", "notification", "realtime"}
commits = []
cur, files = None, []
for line in log.splitlines():
    if line.startswith("@@"):
        if cur:
            commits.append((cur, files))
        cur, files = line[2:], []
    elif line.strip():
        files.append(line.strip())
if cur:
    commits.append((cur, files))


def area(p: str) -> str | None:
    s = p.split("/")
    if s[0] == "services" and len(s) > 2 and s[1] in SERVICES:
        return f"service:{s[1]}"
    if s[0] == "clients" and len(s) > 1:
        return "client"
    if s[0] in ("kernel", "platform"):
        return "shared"
    return None


rows = []
for h, fs in commits:
    areas = {a for a in (area(f) for f in fs) if a}
    if areas:
        rows.append((h, areas))
svc_only = [r for r in rows if all(a.startswith("service:") for a in r[1])]
n_svc = Counter(sum(1 for a in r[1] if a.startswith("service:")) for r in rows)
single = sum(1 for r in rows if len(r[1]) == 1)
with_client = sum(1 for r in rows if "client" in r[1] and any(a.startswith("service:") for a in r[1]))
lines = [f"git revision {rev}; code commit {g.git_head()}", f"{len(commits)} non-merge commits, {len(rows)} touch services, clients, platform or kernel",
         f"commits touching exactly one area: {single} ({100 * single / len(rows):.0f} %)",
         "services touched per commit (commits that touch at least one service): " + ", ".join(f"{k}: {v}" for k, v in sorted(n_svc.items())),
         f"commits touching a service and a client: {with_client}",
         f"commits touching 2 or more services: {sum(v for k, v in n_svc.items() if k >= 2)}"]
open(ROOT / "report/data/ch04-change-locality.txt", "w").write("\n".join(lines) + "\n")
with open(ROOT / "report/data/ch04-change-locality.csv", "w", newline="") as fh:
    w = csv.writer(fh)
    w.writerow(["commit", "areas"])
    for h, a in rows:
        w.writerow([h, " ".join(sorted(a))])
print("\n".join(lines))

# ---- churn: non-merge commits that touched each layer of the chat service, the kernel and the platform (used in chapter 7) ----
churn_paths = ["services/chat/internal/domain", "services/chat/internal/application", "services/chat/internal/adapters/inbound",
               "services/chat/internal/adapters/outbound", "services/chat/internal/entrypoints", "services/chat/contract", "kernel/src", "platform/src"]
churn = []
for pth in churn_paths:
    n = len(subprocess.check_output(["git", "-C", str(ROOT), "log", rev, "--no-merges", "--format=%h", "--", pth], text=True).split())
    churn.append(f"{pth}: {n} commits")
with open(ROOT / "report/data/ch04-change-locality.txt", "a") as fh:
    fh.write("churn (non-merge commits touching the path):\n" + "\n".join(churn) + "\n")
print("\n".join(churn))
