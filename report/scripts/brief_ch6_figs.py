"""Condensed report, chapter 6 (Delivery, testing and operations).

Run:   cd report/scripts && CHROME=/usr/bin/google-chrome python3 brief_ch6_figs.py [name ...]
Out:   report/figures/fig-b6-<name>.png

Facts checked against main on 2026-11-18:
  pipeline  .github/workflows/pull-request.yml (changes, gate, supply-chain, terraform-plan),
            .github/workflows/deploy-dev.yml (changes, migrate, 14-leg services matrix, web, admin, smoke;
            legs call deploy-service.sh --no-smoke), scripts/deploy-service.sh (describe-alarms failing -> "None" ->
            watch skipped), terraform/bootstrap/oidc.tf (CI role has no cloudwatch action)
  commits   git log main --date=format:%G-W%V; git tag (v1.0.0..v8.0.0 dated 2026-09-25..27, ISO week 39)
  pyramid   unit: 3,155 tests in 342 files (vitest.unit.config.ts, measured by the lead); integration: 59 files
            (git ls-files '*tests/integration/*.test.ts'); e2e: 113 spec files under tests/e2e; 6 scripts/smoke-*.sh;
            report/qa/qa-run-2026-11-18.md
"""
from __future__ import annotations

import sys

from ott_kit_c123 import Fig, STYLE, text_w

STYLE["handonly"] = dict(fill="#ffffff", stroke="#78909c", shape="square", dash="2,5", width=2.2, pattern=None, tag="HAND ONLY")


def fig_pipeline():
    c = Fig(1, "From pull request to a running function",
            "two workflows and one script; the dotted steps run on a hand deploy but are skipped in CI")
    # band 1
    c.group(20, 95, 1080, 255, "Check Pull Request  (pull-request.yml, every pull request to main)")
    for x, t, ls in [(140, "changes", ["paths-filter: code,", "database, terraform"]),
                     (390, "gate", ["lint, arch rules,", "unit, integration"]),
                     (650, "supply-chain", ["file guard, pnpm audit,", "gitleaks (all history)"]),
                     (910, "terraform-plan", ["plan only; apply is", "a human action"])]:
        c.box(x, 190, t, ls, "stage", w=220, h=86, title_size=16, line_gap=20, tag_text="JOB")
    c.edge("path", [(250, 190), (280, 190)])
    # band 2
    c.group(20, 275, 1080, 440, "Deploy to Dev  (deploy-dev.yml, every push to main; OIDC role, no stored keys)")
    xs2 = [120, 330, 540, 750, 960]
    for x, t, ls in zip(xs2, ["changes", "migrate", "services", "web, admin", "smoke"],
                        [["which legs changed"], ["forward-only SQL", "if a migration changed"], ["14 legs, changed", "ones only"],
                         ["build, S3 sync,", "CloudFront purge"], ["/ gives 200,", "/api/v1/me gives 401"]]):
        c.box(x, 372, t, ls, "stage", w=180, h=86, title_size=16, line_gap=20, tag_text="JOB")
    for a, b in zip(xs2, xs2[1:]):
        c.edge("path", [(a + 90, 372), (b - 90, 372)])
    # band 3
    c.group(20, 460, 1080, 740, "scripts/deploy-service.sh  (one function, called by each leg)")
    xs3 = [120, 330, 540, 750, 960]
    c.box(120, 555, "1 bundle", ["esbuild, upload,", "publish a version"], "stage", w=180, h=86, title_size=16, line_gap=20, tag_text="STEP")
    c.box(330, 555, "2 move alias", ["live -> new version,", "remember the old"], "stage", w=180, h=86, title_size=16, line_gap=20, tag_text="STEP")
    c.box(540, 555, "3 smoke test", ["CI passes", "--no-smoke"], "handonly", w=180, h=86, title_size=16, line_gap=20)
    c.box(750, 555, "4 alarm watch", ["10 min; CI role has", "no CloudWatch access"], "handonly", w=180, h=86, title_size=16, line_gap=20)
    c.box(960, 555, "done", ["live = new"], "stage", w=180, h=86, title_size=16, line_gap=20, tag_text="STEP")
    for a, b in zip(xs3, xs3[1:]):
        c.edge("path", [(a + 90, 555), (b - 90, 555)])
    c.box(645, 690, "rollback", ["alias back to", "the old version"], "stage", w=170, h=80, title_size=16, line_gap=20, tag_text="STEP")
    c.edge("event", [(540, 598), (540, 690), (560, 690)], "smoke failed", 470, 640)
    c.edge("event", [(750, 598), (750, 690), (730, 690)], "alarm fired", 830, 640)
    c.note(200, 700, "a migration is not rolled back;", 14)
    c.note(200, 720, "the fix is a new one (D-93)", 14)
    c.legend_block(785, [("stage", "Job or script step", "JOB / STEP"), ("handonly", "Runs on a hand deploy only", None)],
                   [("path", "next step"), ("event", "failure: alias moved back")],
                   "Take-away: a deploy is a version plus an alias move, so undoing it is one API call.")
    c.save_fig("fig-b6-pipeline")


def fig_commits():
    weeks = [("W39", 214), ("W40", 187), ("W41", 0), ("W42", 0), ("W43", 65), ("W44", 44), ("W45", 5), ("W46", 24), ("W47", 136)]
    c = Fig(2, "Commits on main per ISO week, 2026",
            "675 commits; W47 runs to Wednesday 18 November; tags and the start of GitHub Actions marked")
    x0, y0, w, h = 110, 120, 920, 380
    vmax = 250
    for t in range(0, vmax + 1, 50):
        y = y0 + h - h * t / vmax
        c.out.append(f'<path d="M{x0},{y} L{x0 + w},{y}" stroke="#cfd8dc" stroke-width="1"/>')
        c.text(x0 - 12, y + 5, f"{t}", 14, anchor="end", color="#455a64")
    c.out.append(f'<path d="M{x0},{y0 + h} L{x0 + w},{y0 + h}" stroke="#263238" stroke-width="1.6"/>')
    c.text(x0 - 70, y0 - 18, "commits", 14, anchor="start", color="#455a64")
    step = w / len(weeks)
    for i, (wk, n) in enumerate(weeks):
        bx = x0 + i * step + step * 0.2
        bw = step * 0.6
        bh = h * n / vmax
        if n == 0:
            c.text(bx + bw / 2, y0 + h - 10, "0", 15, "bold", color="#c62828")
            c.out.append(f'<rect x="{bx}" y="{y0 + h - 4}" width="{bw}" height="4" fill="none" stroke="#c62828" stroke-dasharray="3,3"/>')
        else:
            c.bar(bx, y0 + h - bh, bw, bh, fill="#90caf9", stroke="#1565c0")
            c.text(bx + bw / 2, y0 + h - bh - 8, f"{n}", 15, "bold", color="#263238")
        c.text(bx + bw / 2, y0 + h + 24, wk, 15, color="#263238")
    # markers
    xw39 = x0 + 0.5 * step
    c.note(xw39 + 50, y0 + 12, "tags v1.0.0 .. v8.0.0", 14, color="#37474f", bold=True)
    c.note(xw39 + 50, y0 + 30, "(25-27 Sep)", 14)
    c.out.append(f'<path d="M{xw39 + 46},{y0 + 18} L{xw39 + 30},{y0 + 32}" stroke="#455a64" stroke-width="1.4"/>')
    xa = x0 + 5 * step + step * 0.2 * 0.5 + step * 0.05
    xa = x0 + 5 * step + step * (1 / 7)  # Tuesday 27 Oct inside W44
    c.out.append(f'<path d="M{xa},{y0 + 40} L{xa},{y0 + h}" stroke="#6a1b9a" stroke-width="2" stroke-dasharray="8,5"/>')
    c.note(xa + 8, y0 + 56, "GitHub Actions runs", 14, color="#6a1b9a", bold=True)
    c.note(xa + 8, y0 + 74, "from 27 Oct", 14, color="#6a1b9a")
    c.note(x0 + 2.5 * step, y0 + h - 40, "no commits", 14, anchor="middle", color="#c62828")
    c.legend_bars(y0 + h + 70, [("#90caf9", "", None, "commits in that week"), ("#ffffff", "3,3", None, "week with no commit")],
                  [], "Take-away: releases were tagged in one burst; W41 and W42 had no commit, so the rhythm was not weekly.")
    c.save_fig("fig-b6-commits")


def fig_pyramid():
    c = Fig(3, "The test layers, with their counts on main",
            "narrow at the top: fewer, slower tests that need more of the real system")
    cx, top, bot = 470, 110, 560
    levels = [("manual QA on deployed dev", "2 runs (17 and 18 Nov)", "#fce4ec", "#ad1457", "", "browser + scripts"),
              ("smoke scripts", "6 scripts, deployed dev", "#ede7f6", "#4527a0", "", "curl, real AWS"),
              ("end-to-end (Playwright)", "113 spec files", "#e8f5e9", "#2e7d32", "", "local stack"),
              ("integration", "59 files", "#fff3e0", "#e65100", "", "real Postgres + LocalStack"),
              ("unit", "3,155 tests in 342 files", "#e3f2fd", "#1565c0", "", "no I/O, fakes")]
    n = len(levels)
    gap = 8
    hh = (bot - top - gap * (n - 1)) / n
    wt, wb = 300, 800
    for i, (name, cnt, fill, stroke, _, env) in enumerate(levels):
        ya = top + i * (hh + gap)
        yb = ya + hh
        wa = wt + (wb - wt) * (ya - top) / (bot - top)
        wbb = wt + (wb - wt) * (yb - top) / (bot - top)
        pts = f"{cx - wa / 2},{ya} {cx + wa / 2},{ya} {cx + wbb / 2},{yb} {cx - wbb / 2},{yb}"
        c.out.append(f'<polygon points="{pts}" fill="{fill}" stroke="{stroke}" stroke-width="2.2"/>')
        size = 15 if i == 0 else 16
        c.text(cx, ya + hh / 2 - 2, name, size, "bold", color="#263238")
        c.text(cx, ya + hh / 2 + 18, cnt, 14.5, color="#37474f")
        c.text(cx + wbb / 2 + 24, ya + hh / 2 + 6, env, 14.5, anchor="start", color="#455a64", style="italic")
    c.text(980, top + 6, "runs in CI", 14.5, "bold", anchor="end", color="#455a64")
    c.text(980, top + 26, "gate: unit, integration", 14, anchor="end", color="#455a64")
    c.text(980, top + 44, "deploy: front-door smoke", 14, anchor="end", color="#455a64")
    # static gates base
    yb = bot + 14
    c.bar(cx - wb / 2, yb, wb, 46, fill="#f5f5f5", stroke="#455a64", dash="6,4")
    c.text(cx, yb + 29, "static gates: typecheck, ESLint, Prettier, dependency-cruiser rules, guard scripts", 14.5, color="#263238")
    c.legend_bars(yb + 90, [("#f5f5f5", "6,4", None, "checks that run no code"), ("#e3f2fd", "", None, "a layer of tests")], [],
                  "Take-away: most proof sits in fast unit tests; the deployed stack is checked by smoke scripts and two manual runs.")
    c.save_fig("fig-b6-pyramid")


FIGS = {"pipeline": fig_pipeline, "commits": fig_commits, "pyramid": fig_pyramid}

if __name__ == "__main__":
    for key in [a for a in sys.argv[1:] if not a.startswith("--")] or list(FIGS):
        FIGS[key]()
