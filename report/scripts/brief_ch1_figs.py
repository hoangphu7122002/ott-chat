"""Condensed report, Chapter 1 figures (servant-thesis kit, see ott_kit_c123.py).
Run:  cd report/scripts && CHROME=/usr/bin/google-chrome python3 brief_ch1_figs.py
Out:  report/figures/fig-b1-five-stages.png, fig-b1-allocation.png

Sources (main at 7512db1, 2026-11-18):
- 75 FR, 21 NFR, 17 use cases: docs/requirements.md sections 2, 3, 6-7
- 7 ADRs: ls docs/ADR; decisions up to D-153: docs/decisions.md
- 8 services: ls services; 4 clients: clients/{web,admin,mobile,macos}
- 6 smoke scripts: ls scripts/smoke-*.sh; 14 deploy legs: .github/workflows/deploy-dev.yml
- allocation marks: git log main --no-merges --author=<id> --name-only, grouped by top-level path
"""
from ott_kit_c123 import Fig


def fig_five_stages():
    c = Fig(1, "Five stages and their evidence", "requirement, design, code, test, deploy: each leaves files in the repository (main, 18 November 2026)")
    st = [("1 Requirement", ["75 FR, 21 NFR,", "17 use cases"], ["docs/requirements.md", "traceability, section 5"]),
          ("2 Design", ["7 ADRs, D-01 to D-153,", "module, C&C, allocation"], ["docs/decisions.md", "docs/ADR/, docs/2026-11-15/"]),
          ("3 Code", ["8 services, 4 clients,", "675 commits, PRs to #204"], ["services/ clients/", "kernel/ platform/"]),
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


def fig_allocation():
    c = Fig(2, "Work assignment (allocation view)", "which member works on which part of the repository, from files changed per author on main")
    cols = ["terraform/\nscripts/, .github/", "seven core services\n(all but ai)", "services/ai", "clients/web,\nclients/admin", "clients/macos,\nclients/mobile", "docs/"]
    rows = [("Hoàng Phú (leader)", [2, 2, 1, 2, 2, 2]), ("Lê Phương Các", [0, 1, 0, 2, 0, 1]), ("Huỳnh Thanh Thống", [0, 1, 2, 1, 0, 2]), ("Nguyễn Quang Huy", [1, 0, 2, 0, 0, 1])]
    x0, cw, y0 = 215, 145, 150
    for j, col in enumerate(cols):
        for k, ln in enumerate(col.split("\n")):
            c.text(x0 + j * cw + cw / 2, y0 - 38 + k * 16, ln, 13, "bold")
    c.line([(40, y0 - 4), (x0 + 6 * cw, y0 - 4)], "supply")
    for i, (n, vals) in enumerate(rows):
        y = y0 + 16 + i * 64
        c.box(125, y + 22, n, [], "actor", w=190, h=48, title_size=15, tag_text="MEMBER")
        for j, v in enumerate(vals):
            cx, cy = x0 + j * cw + cw / 2, y + 22
            if v == 2:
                c.out.append(f'<circle cx="{cx}" cy="{cy}" r="16" fill="#263238" stroke="#263238" stroke-width="2"/>')
            elif v == 1:
                c.out.append(f'<circle cx="{cx}" cy="{cy}" r="16" fill="#ffffff" stroke="#263238" stroke-width="2.4"/>')
    for j in range(7):
        c.line([(x0 + j * cw, y0 - 4), (x0 + j * cw, y0 + 16 + 4 * 64 - 8)], "supply")
    ly = y0 + 16 + 4 * 64 + 20
    c.note(44, ly, "Evidence: git log --no-merges on main, files changed per author and top-level folder. Coding agents worked under the leader's identity.", 14)
    c.out.append('<circle cx="60" cy="%d" r="14" fill="#263238"/>' % (ly + 46))
    c.text(86, ly + 52, "main responsibility", 15, anchor="start")
    c.out.append('<circle cx="300" cy="%d" r="14" fill="#ffffff" stroke="#263238" stroke-width="2.4"/>' % (ly + 46))
    c.text(326, ly + 52, "contributes", 15, anchor="start")
    c.text(44, ly + 92, "Take-away: the leader holds the infrastructure and most services; the others took sign-in, the AI service and the provider adapters.", 15.5, "bold", "start", "#37474f")
    c.H = ly + 115
    c.save_fig("fig-b1-allocation")


if __name__ == "__main__":
    fig_five_stages()
    fig_allocation()
