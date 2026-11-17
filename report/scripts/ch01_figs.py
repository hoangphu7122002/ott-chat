"""Chapter 1 figures, drawn with the servant-thesis kit (see ott_kit_c123.py).
Run:  python3 report/scripts/ch01_figs.py     (needs Google Chrome; writes report/figures/fig-ch01-*.png and figures/svg/)

Sources of every number (also in report/qa/01-factcheck.md):
- commits per ISO week: `git log --format=%ad --date=format:%G-W%V` on main at 54bb684 (author dates, 555 commits)
- release tags: `git tag -l --format='%(refname:short) %(creatordate:short)'`
- brief items and FR group sizes: docs/requirements.md sections 0, 2 and 5
"""
from ott_kit_c123 import Fig


def fig_context():
    c = Fig(1, "System context", "who uses ott-chat, and which outside parties it relies on")
    acts = [("A1 Guest", "registers, signs in"), ("A2 User", "chats, reacts, uploads"), ("A3 Group Owner", "administers a group"), ("A4 Admin", "statistics, locks accounts")]
    ys = [150, 235, 320, 405]
    for (t, d), y in zip(acts, ys):
        c.box(105, y, t, [d], "actor", w=180, h=64, title_size=16)
        c.line([(195, y), (212, y)], "path")
    c.line([(212, 150), (212, 405)], "path")
    cl = [("Web and admin", "React single-page apps"), ("Apple app", "Swift, macOS 14 and iOS 17"), ("Android app", "Capacitor 8 wrapper")]
    cys = [160, 280, 400]
    for (t, d), y in zip(cl, cys):
        c.box(360, y, t, [d], "client", w=220, h=74, title_size=16)
        c.edge("path", [(212, y), (248, y)])
        c.line([(470, y), (490, y)], "path")
    c.line([(490, 160), (490, 400)], "path")
    c.group(590, 110, 800, 440, "ott-chat backend")
    c.box(700, 220, "7 services", ["13 Lambda functions", "REST, WebSocket, queues"], "service", w=190, h=92, title_size=16)
    c.box(700, 350, "Event bus", ["SNS, five SQS queues"], "queue", w=190, h=72, title_size=16)
    c.edge("path", [(700, 266), (700, 314)])
    c.edge("runtime", [(490, 220), (608, 220)], "HTTPS, WSS", 548, 203)
    c.note(700, 412, "A5 System acts here", anchor="middle")
    ex = [("Supabase", "Auth and PostgreSQL", "external", 150), ("Neon", "PostgreSQL: chat, analytics", "external", 235), ("AI vendor API", "OpenAI or Google Gemini", "external", 320), ("S3, DynamoDB", "media, WebSocket connections", "store", 405)]
    for t, d, k, y in ex:
        c.box(965, y, t, [d], k, w=220, h=70 if k == "external" else 76, title_size=16)
        c.line([(800, y), (832, y)], "path") if False else None
        c.edge("path", [(832, y), (853, y)])
    c.line([(800, 275), (832, 275)], "path")
    c.line([(832, 150), (832, 405)], "path")
    c.note(44, 475, "Authentication is delegated to Supabase Auth (D-36). Every authorisation decision is ours (FR-1.9, D-49).", 14.5)
    c.legend_block(505, ["actor", "client", "service", "queue", "external", "store"], ["path", "runtime"],
                   "Take-away: we build the services and the clients, and we rent the identity provider, two databases and the AI models.")
    c.save_fig("fig-ch01-context")


def fig_five_stages():
    c = Fig(2, "Five stages and their evidence", "requirement, design, code, test, deploy: each leaves a file in the repository")
    st = [("1 Requirement", ["brief, FR and NFR,", "15 use cases"], ["docs/requirements.md"]),
          ("2 Design", ["views, seven ADRs,", "decision log"], ["docs/architecture.md", "docs/decisions.md"]),
          ("3 Code", ["7 services, 4 clients,", "strict layering"], ["services/ clients/", "kernel/ platform/"]),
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
    c = Fig(3, "Commits per week", "main at 54bb684, 555 commits, 21 September to 17 November 2026 (author date)")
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


def fig_traceability():
    c = Fig(5, "From the brief to the requirements", "every binding item of the brief maps to at least one requirement group")
    left = [("1 Accounts and group lists", "FR-1 (9), FR-2 (7)", "accounts, groups"), ("2 Chat 1-to-1 and group", "FR-3 (8), FR-4 (4)", "send, order, history"),
            ("2 Five content types", "FR-5 (9)", "text to reaction"), ("3 Activity statistics", "FR-6 (7)", "pre-aggregated"),
            ("4, 5 Five stages, weekly release", "NFR-12, NFR-13, NFR-19", "deploy, test"), ("6 Solutions of the course", "Chapters 2 to 13", "the report itself")]
    for i, (a, b, d) in enumerate(left):
        y = 130 + i * 68
        c.box(260, y, a, [], "doc", w=420, h=52, title_size=16, tag_text="BRIEF")
        c.box(820, y, b, [d], "service", w=420, h=54, title_size=16, tag_text="REQUIREMENTS" if i < 5 else "REPORT")
        c.edge("path", [(470, y), (610, y)])
    c.note(44, 540, "Groups FR-7 to FR-10 (moderation, notifications, catch-up, AI) are not in the brief; Chapter 2 says why we added them.", 14.5)
    c.legend_block(565, [("doc", "Item of the brief", "BRIEF"), ("service", "Requirement group", "REQUIREMENTS")], [("path", "is answered by")],
                   "Take-away: items 1 to 3 map to 44 functional requirements (FR-1 to FR-6), and items 4 to 6 to process requirements and to this report.")
    c.save_fig("fig-ch01-traceability")


if __name__ == "__main__":
    for f in (fig_context, fig_five_stages, fig_commits, fig_report_map, fig_traceability):
        f()
