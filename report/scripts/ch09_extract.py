"""Extract the weekly delivery numbers for chapter 9 (and the QA run counts for chapter 10).

Needs: git, gh (authenticated, read access to the repository), and a clone of main in OTT_REPO.
  OTT_REPO=/path/to/ott-chat python3 report/scripts/ch09_extract.py
Writes report/scripts/data/ch09-weekly.csv. Weeks start on Monday 2026-09-21 (the first commit).
Commit dates are author dates (git log --format=%ad). Pull requests are counted by mergedAt (gh pr list).
Actions runs are counted by createdAt; a run with an empty workflow name and conclusion startup_failure never started.
"""
import csv, datetime, json, os, subprocess, collections
REPO = os.environ.get("OTT_REPO", "/Users/hoangphu/Downloads/ott-chat")
START = datetime.date(2026, 9, 21)
def sh(*a): return subprocess.run(a, cwd=REPO, capture_output=True, text=True, check=True).stdout
week = lambda d: (d - START).days // 7
commits = collections.Counter(week(datetime.date.fromisoformat(l)) for l in sh("git", "log", "--format=%ad", "--date=short").split())
prs = json.loads(sh("gh", "pr", "list", "--state", "all", "--limit", "1000", "--json", "mergedAt"))
merged = collections.Counter(week(datetime.date.fromisoformat(p["mergedAt"][:10])) for p in prs if p["mergedAt"])
runs = json.loads(sh("gh", "run", "list", "--limit", "3000", "--json", "workflowName,conclusion,createdAt"))
cnt = collections.defaultdict(collections.Counter)
for r in runs:
    w = week(datetime.date.fromisoformat(r["createdAt"][:10]))
    name = r["workflowName"] or "never started"
    cnt[w][(name, r["conclusion"])] += 1
n = max(commits) + 1
with open(os.path.join(os.path.dirname(__file__), "data", "ch09-weekly.csv"), "w", newline="") as f:
    wr = csv.writer(f)
    wr.writerow(["week_start", "commits", "merged_prs", "deploy_success", "deploy_failure", "pr_check_success", "pr_check_failure",
                 "dependabot_runs", "never_started"])
    for w in range(n):
        c = cnt[w]
        wr.writerow([(START + datetime.timedelta(days=7 * w)).isoformat(), commits[w], merged[w],
                     c[("Deploy to Dev", "success")], c[("Deploy to Dev", "failure")],
                     c[("Check Pull Request", "success")], c[("Check Pull Request", "failure")] + c[("Check Pull Request", "cancelled")],
                     sum(v for (nm, _), v in c.items() if nm == "Dependabot Updates"),
                     c[("never started", "startup_failure")]])
print(open(os.path.join(os.path.dirname(__file__), "data", "ch09-weekly.csv")).read())
