"""Chapter 1 figures, drawn with the servant-thesis kit (see ott_kit_c123.py).
Run:  python3 report/scripts/ch01_figs.py     (needs Google Chrome; writes report/figures/fig-ch01-*.png and figures/svg/)

Sources of every number (also in report/qa/01-factcheck.md):
- commits per ISO week: `git log --format=%ad --date=format:%G-W%V` on main at 54bb684 (author dates, 555 commits)
- release tags: `git tag -l --format='%(refname:short) %(creatordate:short)'`
- brief items and FR group sizes: docs/requirements.md sections 0, 2 and 5
"""
from ott_kit_c123 import Fig


def fig_context():
    c = Fig(1, "System context (C4 level 1)", "ott-chat as one box: the people who use it and the outside systems it depends on")
    ppl = [("Guest", "A1: registers, signs in", "registers [HTTPS]", 140), ("User", "A2: chats, reacts, uploads", "chats [HTTPS, WSS]", 250),
           ("Group Owner", "A3: administers a group", "manages groups [HTTPS]", 360), ("Admin", "A4: statistics, account locks", "reads statistics [HTTPS]", 470)]
    for t, d, lab, y in ppl:
        c.box(125, y, t, ["[Person]", d], "actor", w=230, h=84, title_size=16, line_gap=19, tag_text="PERSON")
        ty = 250 + (y - 140) / 330 * 110
        c.edge("path", [(240, y), (452, ty)])
        c.label("path", 345, (y + ty) / 2 - 4, lab)
    c.box(565, 305, "ott-chat", ["[Software System]", "messaging, groups, media,", "1-1 calls, statistics,", "moderation, AI help"], "service", w=230, h=150, title_size=19, line_gap=22, tag_text="SYSTEM")
    ex = [("Supabase", "[External System]", "sign-in, identity data", "signs users in, stores identity [HTTPS, SQL over TLS]", 170),
          ("Neon", "[External System]", "chat, analytics; notif, ai", "stores chat, stats, notif/ai [SQL over TLS]", 305),
          ("AI vendor API", "[External System]", "OpenAI or Google Gemini", "translates, summarises [HTTPS]", 440)]
    for t, k, d, lab, y in ex:
        c.box(965, y, t, [k, d], "external", w=230, h=84, title_size=16, line_gap=19, tag_text="EXTERNAL")
        sy = 250 + (y - 170) / 270 * 110
        c.edge("path", [(680, sy), (850, y)])
        c.label("path", 765, (sy + y) / 2 - 6, {170: "identity data [TLS]", 305: "chat data [TLS]", 440: "prompts [HTTPS]"}[y])
    c.note(44, 548, "Auth is delegated to Supabase (D-36); authorisation is ours (FR-1.9, D-49). D-184 Neon notif/ai cutover pending.", 14.5)
    c.legend_block(572, [("actor", "Person", "PERSON"), ("service", "Software system we built", "SYSTEM"), ("external", "System we rent", "EXTERNAL")], ["path"],
                   "Take-away: we build one system and rent the identity provider, Neon databases and the AI models.")
    c.save_fig("fig-ch01-context")


def fig_five_stages():
    c = Fig(2, "Five stages and their evidence", "requirement, design, code, test, deploy: each leaves a file in the repository")
    st = [("1 Requirement", ["brief, FR and NFR,", "use cases"], ["docs/requirements.md"]),
          ("2 Design", ["views, seven ADRs,", "decision log"], ["docs/architecture.md", "docs/decisions.md"]),
          ("3 Code", ["8 services, 4 clients,", "strict layering"], ["services/ clients/", "kernel/ platform/"]),
          ("4 Test", ["unit, integration,", "e2e, smoke, QA"], ["make ci, tests/e2e", "scripts/smoke-*.sh"]),
          ("5 Deploy", ["Terraform, scripts,", "tagged releases"], ["terraform/live/dev", "git tags v1 to v8"])]
    xs = [120, 335, 550, 765, 980]
    c.group(10, 108, 1090, 232, "Brief item 5: release to the cloud every week")
    for x, (t, ls, d) in zip(xs, st):
        c.box(x, 172, t, ls, "stage", w=190, h=96, title_size=16)
        c.box(x, 305, d[0], d[1:], "doc", w=190, h=76, title_size=14.5, line_gap=20)
        c.edge("supply", [(x, 220), (x, 266)])
    for a, b in zip(xs[:-1], xs[1:]):
        c.edge("path", [(a + 95, 172), (b - 95, 172)])
    c.edge("event", [(980, 343), (980, 392), (120, 392), (120, 345)], "a defect returns as a fix that cites its own FR id", 550, 387)
    c.legend_block(430, ["stage", "doc"], ["path", "supply", "event"],
                   "Take-away: every stage leaves a file, and a defect found late goes back to the code stage as a fix with a requirement id.")
    c.save_fig("fig-ch01-five-stages")


def fig_commits():
    c = Fig(3, "Commits per week", "main at 54bb684, 555 commits, 21 September to 17 November 2026 (author date; a dated snapshot)")
    data = [("W39", "21 Sep", 214), ("W40", "28 Sep", 187), ("W41", "5 Oct", 0), ("W42", "12 Oct", 0), ("W43", "19 Oct", 65), ("W44", "26 Oct", 43), ("W45", "2 Nov", 5), ("W46", "9 Nov", 23), ("W47", "16 Nov", 18)]
    base, sc, x0, bw, gap = 420, 1.15, 100, 66, 38
    for v in (0, 100, 200):
        y = base - v * sc
        c.line([(x0 - 20, y), (x0 + 9 * (bw + gap) - gap + 10, y)], "supply")
        c.text(x0 - 28, y + 5, str(v), 14, anchor="end")
    for i, (w, d, v) in enumerate(data):
        x = x0 + i * (bw + gap)
        if v:
            c.bar(x, base - v * sc, bw, v * sc, fill="#cfd8dc", pattern="p-ai" if i < 2 else None)
        else:
            c.bar(x, base - 10, bw, 10, fill="#ffffff", dash="5,4", sw=1.8)
        c.text(x + bw / 2, base - v * sc - 10 if v else base - 20, str(v), 15, "bold")
        c.text(x + bw / 2, base + 24, w, 14.5, "bold")
        c.text(x + bw / 2, base + 44, d, 13.5)
    c.edge("supply", [(318, 232), (276, 232)])
    c.note(326, 238, "W39 and W40 hold all eight release tags, v1.0.0 to v8.0.0 (25 to 27 Sep)")
    c.note(393, 330, "no commit in two weeks", anchor="middle")
    c.edge("supply", [(393, 340), (393, 384)])
    c.legend_bars(500, [("#cfd8dc", "", "p-ai", "week with release tags"), ("#cfd8dc", "", None, "week with commits"), ("#ffffff", "5,4", None, "week without a commit")],
                  [("supply", "annotation")],
                  "Take-away: the project was active in seven of nine weeks, and all eight tags fall in the first one.")
    c.save_fig("fig-ch01-commits-per-week")


def fig_report_map():
    c = Fig(4, "Map of the report", "13 chapters and the course concept each one carries")
    c.box(550, 120, "Brief (docs/requirements.md section 0) and course vocabulary", ["Richards and Ford; Martin"], "doc", w=1040, h=60, title_size=16, tag_text="INPUT")
    rows = [[("1 Introduction", "brief, team, process"), ("2 Requirements", "FR, NFR, characteristics"), ("3 Architecture", "style, views, decisions"), ("4 Services, data", "partitioning, ownership")],
            [("5 Flows", "ten runtime flows"), ("6 Principles", "SOLID, clean layers"), ("7 Metrics", "Ca, Ce, I, A, D, connascence"), ("8 Distributed", "8 fallacies, logging")],
            [("9 Delivery", "IaC, releases, rollback"), ("10 Testing", "surfaces, QA round"), ("11 Security, cost", "seven layers, $0"), ("12 Clients", "web, admin, native")]]
    xs = [135, 405, 675, 945]
    for r, row in enumerate(rows):
        y = 215 + r * 100
        for ci, (t, d) in enumerate(row):
            this = r == 0 and ci < 3
            c.box(xs[ci], y, t, [d], "service" if this else "doc", w=240, h=74, title_size=16, tag_text="THIS PART" if this else "CHAPTER")
            if ci < 3:
                c.edge("path", [(xs[ci] + 120, y), (xs[ci + 1] - 120, y)])
    c.box(550, 520, "13 Evaluation", ["trade-offs revisited, limits, future work"], "doc", w=1040, h=60, title_size=16, tag_text="CHAPTER")
    c.legend_block(590, [("service", "Chapters of this part", "THIS PART"), ("doc", "Other chapter", "CHAPTER")], [("path", "reading order inside a row")],
                   "Take-away: chapters 1 to 3 state what was asked and what shape the answer has; chapters 4 to 12 go deep on each part.")
    c.save_fig("fig-ch01-report-map")


def fig_allocation():
    c = Fig(5, "Work assignment (allocation view)", "which member works on which part of the repository; roles to be confirmed by the team")
    cols = ["terraform/\nscripts/, .github/", "seven core services\n(all but ai)", "services/ai", "clients/web,\nclients/admin", "clients/macos,\nclients/mobile", "docs/, QA,\naudits"]
    rows = [("Member 1 (leader)", [2, 2, 1, 2, 2, 2]), ("Member 2", [0, 1, 0, 2, 0, 2]), ("Member 3", [0, 1, 2, 1, 0, 2]), ("Member 4", [2, 0, 1, 0, 0, 0])]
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
    c.note(44, ly, "Evidence: commits per path and author in git log (Table 1.3); roles from the QA report of 17 November. Names and IDs are still to be filled in.", 14)
    c.out.append('<circle cx="60" cy="%d" r="14" fill="#263238"/>' % (ly + 46)); c.text(86, ly + 52, "main responsibility", 15, anchor="start")
    c.out.append('<circle cx="300" cy="%d" r="14" fill="#ffffff" stroke="#263238" stroke-width="2.4"/>' % (ly + 46)); c.text(326, ly + 52, "contributes", 15, anchor="start")
    c.text(44, ly + 92, "Take-away: the leader holds the infrastructure and most services; the others took the AI service, sign-in and the deploy pipeline.", 15.5, "bold", "start", "#37474f")
    c.H = ly + 115
    c.save_fig("fig-ch01-allocation")


if __name__ == "__main__":
    for f in (fig_context, fig_five_stages, fig_commits, fig_report_map, fig_allocation):
        f()
