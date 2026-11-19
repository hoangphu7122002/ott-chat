"""Count the tests of chapter 10 by running or listing them (nothing is estimated).

Needs a clone of main with `pnpm install` done (OTT_REPO). Writes report/scripts/data/ch10-tests.csv.
  unit        : vitest run, the real run (no Docker, no AWS): passed tests per package, 2026-11-18 (re-run after the refresh); two files fail to load for missing deps in a worktree and add no tests
  integration : vitest list (collection only; running them needs `make dev-up`, Docker)
  e2e         : playwright test --list; E2E_QA=1 QA_ALLOW_DEFAULT_DB=1 adds tests/e2e/qa (listing only runs no psql)
  swift       : static count of @Test in clients/macos/Tests (not run here)
"""
import csv, json, os, subprocess, collections, re, tempfile
REPO = os.environ.get("OTT_REPO", "/Users/hoangphu/Downloads/ott-chat")
OUT = os.path.join(os.path.dirname(__file__), "data", "ch10-tests.csv")
def run(*a, env=None):
    e = dict(os.environ); e.update(env or {})
    return subprocess.run(a, cwd=REPO, capture_output=True, text=True, env=e)
def pkg(path):
    p = path.replace(REPO.rstrip("/") + "/", "").split("/")
    return "/".join(p[:2]) if p[0] in ("services", "clients", "tools") else p[0]
rows = []
with tempfile.TemporaryDirectory() as t:
    j = os.path.join(t, "u.json")
    run("npx", "vitest", "run", "--config", "vitest.unit.config.ts", "--reporter=json", f"--outputFile={j}")
    d = json.load(open(j))
    n, f = collections.Counter(), collections.Counter()
    for r in d["testResults"]:
        n[pkg(r["name"])] += len(r["assertionResults"]); f[pkg(r["name"])] += 1
    for k in sorted(n): rows.append(["unit", k, f[k], n[k]])
    rows.append(["unit", "TOTAL passed/failed", d["numPassedTests"], d["numFailedTests"]])
    li = json.loads(run("npx", "vitest", "list", "--config", "vitest.integration.config.ts", "--json").stdout)
    n, f = collections.Counter(), collections.defaultdict(set)
    for r in li: n[pkg(r["file"])] += 1; f[pkg(r["file"])].add(r["file"])
    for k in sorted(n): rows.append(["integration", k, len(f[k]), n[k]])
def pw(env):
    out = run("npx", "playwright", "test", "--list", env=env).stdout.strip().splitlines()[-1]
    m = re.search(r"Total: (\d+) tests? in (\d+) files?", out); return int(m[1]), int(m[2])
t, f = pw({}); rows.append(["e2e", "tests/e2e (default)", f, t])
t2, f2 = pw({"E2E_QA": "1", "QA_ALLOW_DEFAULT_DB": "1"}); rows.append(["e2e", "tests/e2e/qa (evaluator suite)", f2 - f, t2 - t])
t3, f3 = pw({"E2E_QA": "1", "QA_ALLOW_DEFAULT_DB": "1", "X": "1"}) if False else (None, None)
sw = run("grep", "-rhoE", "@Test\\b", "clients/macos/Tests").stdout.split()
sf = run("grep", "-rlE", "@Test\\b", "clients/macos/Tests").stdout.split()
rows.append(["swift", "clients/macos/Tests (static @Test count)", len(sf), len(sw)])
with open(OUT, "w", newline="") as fh:
    w = csv.writer(fh); w.writerow(["surface", "package", "files", "tests"]); w.writerows(rows)
print(open(OUT).read())
