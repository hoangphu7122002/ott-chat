"""Condensed report, Chapter 1 figures (servant-thesis kit, see ott_kit_c123.py).
Run:  cd report/scripts && CHROME=/usr/bin/google-chrome python3 brief_ch1_figs.py
Out:  report/figures/fig-b1-five-stages.png, fig-b1-allocation.png

Sources (main at 7512db1, 2026-11-18):
- 84 FR, 21 NFR, 18 use cases: docs/requirements.md sections 2, 3, 6-7
- 7 ADRs: ls docs/ADR; decisions up to D-153: docs/decisions.md
- 8 services: ls services; 4 clients: clients/{web,admin,mobile,macos}
- 6 smoke scripts: ls scripts/smoke-*.sh; 14 deploy legs: .github/workflows/deploy-dev.yml
- allocation marks: git log main --no-merges --author=<id> --name-only, grouped by top-level path
"""
from ott_kit_c123 import Fig


def fig_five_stages():
    c = Fig(1, "Five stages and their evidence", "requirement, design, code, test, deploy: each leaves files in the repository (main, 18 November 2026)")
    st = [("1 Requirement", ["84 FR, 21 NFR,", "18 use cases"], ["docs/requirements.md", "traceability, section 5"]),
          ("2 Design", ["7 ADRs, D-01 to D-153,", "module, C&C, allocation"], ["docs/decisions.md", "docs/ADR/, docs/2026-11-15/"]),
          ("3 Code", ["8 services, 4 clients,", "759 commits, PRs to #265"], ["services/ clients/", "kernel/ platform/"]),
          ("4 Test", ["unit, integration,", "e2e, 6 smoke scripts"], ["make ci, tests/e2e", "scripts/smoke-*.sh"]),
          ("5 Deploy", ["Terraform, CI deploy", "on push, 14 legs"], ["terraform/live/dev", ".github/workflows/"])]
    xs = [120, 335, 550, 765, 980]
    c.group(10, 108, 1090, 232, "Brief item 5: release to the cloud every week")
    for x, (t, ls, d) in zip(xs, st):
        c.box(x, 172, t, ls, "stage", w=200, h=96, title_size=16)
        c.box(x, 305, d[0], d[1:], "doc", w=200, h=76, title_size=14.5, line_gap=20)
        c.edge("supply", [(x, 220), (x, 266)])
    for a, b in zip(xs[:-1], xs[1:]):
        c.edge("path", [(a + 100, 172), (b - 100, 172)])
    c.edge("event", [(980, 343), (980, 392), (550, 392), (550, 345)], "a defect found after deploy returns as a fix", 765, 387)
    c.legend_block(430, ["stage", "doc"], ["path", "supply", ("event", "feedback from a later stage")],
                   "Take-away: every stage leaves a file, and a defect found late goes back to the code stage with a requirement id.")
    c.save_fig("fig-b1-five-stages")


if __name__ == "__main__":
    fig_five_stages()
