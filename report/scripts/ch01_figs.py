"""Chapter 1 figures.  Run: ~/Triton/.venv/bin/python report/scripts/ch01_figs.py   Output: report/figures/fig-ch01-*.png

Sources of every number (also in report/qa/01-factcheck.md):
- commits per ISO week: `git log --format=%ad --date=format:%G-W%V` on main at 54bb684 (author dates, 555 commits)
- release tags v1.0.0..v8.0.0: `git tag -l --format='%(refname:short) %(creatordate:short)'`
- brief items and FR groups: docs/requirements.md section 0 and section 5
"""
from ott_style_c123 import *  # noqa: F401,F403
from ott_style_c123 import plt, box, card, arrow, poly, label, canvas, save, GREY, GREEN, CREAM, WHITE, NOTE


def fig_five_stages():
    fig, ax = canvas(100, 52)
    stages = [
        ("1 Requirement", "brief, actors, FR and NFR,\nuse cases", "docs/requirements.md"),
        ("2 Design", "style, views, decision log,\nseven ADRs", "docs/architecture.md\ndocs/decisions.md"),
        ("3 Code", "7 services, 4 clients,\nstrict layering", "services/ clients/\nkernel/ platform/"),
        ("4 Test", "unit, integration,\nbrowser e2e, smoke", "make ci, make ci-full\ntests/e2e"),
        ("5 Deploy", "Terraform, scripts,\nweekly tagged release", "terraform/ scripts/\ngit tags v1 to v8"),
    ]
    w, g = 17.2, 2.8
    for i, (t, d, a) in enumerate(stages):
        x = 1 + i * (w + g)
        box(ax, x, 22, w, 24, fc=GREEN if i >= 3 else GREY)
        ax.text(x + w / 2, 42, t, ha="center", va="center", fontsize=8.2, fontweight="bold")
        ax.text(x + w / 2, 35, d, ha="center", va="center", fontsize=6.7, linespacing=1.3)
        ax.text(x + w / 2, 26.5, a, ha="center", va="center", fontsize=6.2, style="italic", linespacing=1.3, color="#222222")
        if i < 4:
            arrow(ax, x + w + 0.4, 34, x + w + g - 0.4, 34)
    box(ax, 1, 2, 98, 12, "", fc=WHITE, ls="--")
    ax.text(50, 10.2, "Brief item 5: release modules to the cloud every week", ha="center", va="center", fontsize=7.6, fontweight="bold")
    ax.text(50, 5.2, "every feature cites an FR id in its commit and pull request (AGENTS.md, maintenance rule 2)", ha="center", va="center", fontsize=6.8, style="italic")
    poly(ax, [(91, 22), (91, 16.5), (9, 16.5), (9, 21.6)], ls="--")
    label(ax, 50, 18.2, "feedback: a defect found in test or after deploy returns to code as a fix with its own FR id", fs=6.6)
    save(fig, "fig-ch01-five-stages.png")


def fig_commits_per_week():
    weeks = ["W39\n21 Sep", "W40\n28 Sep", "W41\n5 Oct", "W42\n12 Oct", "W43\n19 Oct", "W44\n26 Oct", "W45\n2 Nov", "W46\n9 Nov", "W47\n16 Nov"]
    commits = [214, 187, 0, 0, 65, 43, 5, 23, 18]
    fig, ax = plt.subplots(figsize=(6.8, 3.1))
    bars = ax.bar(range(9), commits, color="#BDBDBD", edgecolor="#333333", lw=1.2, width=0.62)
    for i, c in enumerate(commits):
        ax.text(i, c + 5, str(c), ha="center", va="bottom", fontsize=8, fontweight="bold")
    ax.set_xticks(range(9))
    ax.set_xticklabels(weeks, fontsize=7.6)
    ax.set_ylabel("commits per ISO week")
    ax.set_ylim(0, 260)
    ax.grid(axis="y", alpha=0.25)
    ax.annotate("eight tags v1.0.0 to v8.0.0,\n25 to 27 Sep", xy=(0, 214), xytext=(1.9, 232), fontsize=7.4, ha="left", va="center",
                arrowprops=dict(arrowstyle="-", lw=0.8, color="#555555"))
    ax.annotate("no commit in\ntwo weeks", xy=(2.5, 4), xytext=(2.5, 62), fontsize=7.4, ha="center", va="center",
                arrowprops=dict(arrowstyle="-|>", lw=0.8, color="#555555"))
    ax.set_title("Commits on main by week (author date; 555 commits, last on 17 Nov)", fontsize=8.6, loc="left")
    save(fig, "fig-ch01-commits-per-week.png")


def fig_context():
    fig, ax = canvas(100, 66)
    box(ax, 1, 1, 98, 64, "", fc=WHITE, ls="--")
    ax.text(3, 62.3, "ott-chat (this report)", fontsize=7.8, style="italic", color=NOTE, va="center")
    # actors left
    acts = [("A1 Guest", "registers, signs in", 52), ("A2 User", "chats, reacts,\nuploads, translates", 40),
            ("A3 Group Owner", "administers groups", 28), ("A4 Admin", "reads system statistics,\nlocks accounts", 16)]
    for t, d, y in acts:
        box(ax, 3, y, 19, 9, "", fc=GREY)
        ax.text(12.5, y + 6.3, t, ha="center", va="center", fontsize=7.4, fontweight="bold")
        ax.text(12.5, y + 2.7, d, ha="center", va="center", fontsize=6.2, linespacing=1.2)
    # clients
    box(ax, 28, 38, 20, 22, "", fc=CREAM)
    ax.text(38, 57, "Clients", ha="center", va="center", fontsize=8, fontweight="bold")
    ax.text(38, 47, "web SPA (React)\nadmin SPA (React)\nmacOS/iOS app (Swift)\nAndroid app (Capacitor)", ha="center", va="center", fontsize=6.6, linespacing=1.4)
    # core
    box(ax, 53, 14, 22, 46, "", fc=GREEN)
    ax.text(64, 56, "Backend", ha="center", va="center", fontsize=8, fontweight="bold")
    ax.text(64, 40, "7 domain services\n(identity, chat, realtime,\nnotification, moderation,\nanalytics, ai)\n13 Lambda functions\nSNS and SQS event bus", ha="center", va="center", fontsize=6.6, linespacing=1.4)
    ax.text(64, 21, "A5 System: moderation,\nnotification, aggregation", ha="center", va="center", fontsize=6.2, style="italic", linespacing=1.3)
    # externals right
    ex = [("Supabase", "Auth + PostgreSQL", 50), ("Neon", "PostgreSQL: chat, analytics", 38.5), ("AI vendor API", "OpenAI or Google Gemini", 27), ("AWS managed", "S3, CloudFront, DynamoDB", 15.5)]
    for t, d, y in ex:
        box(ax, 79, y, 19.5, 9.5, "", fc=GREY)
        ax.text(88.75, y + 6.6, t, ha="center", va="center", fontsize=7.0, fontweight="bold")
        ax.text(88.75, y + 2.9, d, ha="center", va="center", fontsize=5.9, linespacing=1.2)
    for t, d, y in acts:
        ax.plot([22.4, 25], [y + 4.5, y + 4.5], color="#333333", lw=1.3)
    ax.plot([25, 25], [20.5, 56.5], color="#333333", lw=1.3)
    arrow(ax, 25, 49, 27.6, 49)
    arrow(ax, 48.4, 49, 52.6, 49, style="<|-|>")
    label(ax, 50.5, 52.5, "HTTPS,\nWSS", fs=5.8)
    for t, d, y in ex:
        arrow(ax, 75.4, 37 if y > 20 else 30, 78.6, y + 4.7, style="-|>")
    ax.text(50, 6.5, "Authentication is delegated to Supabase Auth (D-36); authorisation is built by the team (FR-1.9, D-49).", ha="center", va="center", fontsize=6.6, style="italic")
    save(fig, "fig-ch01-context.png")


def fig_report_map():
    fig, ax = canvas(100, 74)
    box(ax, 1, 66, 98, 7, "Brief (docs/requirements.md section 0) and course vocabulary (Richards and Ford; Martin)", fc=WHITE, ls="--", fs=7.2)
    rows = [
        [("1 Introduction", "brief, team, process", "requirement 4, 5, 7"), ("2 Requirements", "FR, NFR, characteristics", "drivers, ranking"), ("3 Architecture", "style, views, decisions", "four dimensions"), ("4 Services, data", "partitioning, ownership", "domain partitioning")],
        [("5 Flows", "ten runtime flows", "sequence views"), ("6 Principles", "SOLID, clean layers", "class and component"), ("7 Metrics", "Ca, Ce, I, A, D, LCOM", "connascence"), ("8 Distributed", "8 fallacies, logging", "transactions, contracts")],
        [("9 Delivery", "IaC, releases, rollback", "requirement 5"), ("10 Testing", "surfaces, QA round", "requirement 4"), ("11 Security, cost", "seven layers, $0", "NFR-6 to 9, 16"), ("12 Clients", "web, admin, native", "NFR-17, 18")],
    ]
    w, g, h = 23.0, 2.0, 13.5
    for r, row in enumerate(rows):
        y = 48 - r * 17.5
        for c, (t, d, n) in enumerate(row):
            x = 1 + c * (w + g)
            box(ax, x, y, w, h, fc=GREEN if (r, c) in [(0, 0), (0, 1), (0, 2)] else GREY)
            ax.text(x + w / 2, y + h - 3.0, t, ha="center", va="center", fontsize=7.4, fontweight="bold")
            ax.text(x + w / 2, y + h - 7.0, d, ha="center", va="center", fontsize=6.3)
            ax.text(x + w / 2, y + 2.4, n, ha="center", va="center", fontsize=6.3, style="italic")
    box(ax, 1, 2, 98, 8, "13 Evaluation: trade-offs revisited, limits, future work (architecture vision, Cognito plan)", fc=WHITE, ls="--", fs=7.2)
    save(fig, "fig-ch01-report-map.png")


def fig_traceability():
    fig, ax = canvas(100, 70)
    ax.text(2, 67.5, "Brief (requirements.md section 0)", fontsize=7.4, color=NOTE, va="center")
    ax.text(62, 67.5, "Requirements (section 2, 3)", fontsize=7.4, color=NOTE, va="center")
    left = [("1 Accounts and group lists", "FR-1 (9), FR-2 (7)", 58), ("2 Chat 1-to-1 and group", "FR-3 (8), FR-4 (4)", 47), ("2 Five content types", "FR-5 (9)", 36), ("3 Activity statistics", "FR-6 (7)", 25),
            ("4, 5 Five stages, weekly release", "NFR-12, NFR-13, NFR-19", 14), ("6 Solutions of the course", "chapters 2 to 13", 3)]
    for t, r, y in left:
        box(ax, 1, y, 40, 8, t, fc=GREY, fs=7.2)
        box(ax, 62, y, 37, 8, r, fc=CREAM, fs=7.2)
        arrow(ax, 41.4, y + 4, 61.6, y + 4)
    ax.text(51.5, 61.2, "", fontsize=6)
    label(ax, 51.5, 5.5, "", fs=6)
    save(fig, "fig-ch01-traceability.png")


if __name__ == "__main__":
    for f in (fig_five_stages, fig_commits_per_week, fig_context, fig_report_map, fig_traceability):
        f()
