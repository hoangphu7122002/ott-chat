"""Chapter 2 figures.  Run: ~/Triton/.venv/bin/python report/scripts/ch02_figs.py   Output: report/figures/fig-ch02-*.png

Sources:
- requirement counts per FR group and priority: docs/requirements.md section 2 (counted by report/qa/02-count.py logic, see 02-factcheck.md)
- latency figures: NFR-1 (docs/requirements.md); D-69 (docs/decisions.md) for the warm and cold-start figures; docs/plan/architecture-vision.md
  F16 and section 2 for the 4.2 s live delivery; QA report 2026-11-17 BUG-3 for the 6 to 10 s first load.
- ratings: our own judgement, justified row by row in the chapter text (Table in section 2.7).
"""
from ott_style_c123 import *  # noqa: F401,F403
from ott_style_c123 import plt, box, card, arrow, poly, label, canvas, save, GREY, GREEN, CREAM, WHITE, NOTE
from matplotlib.patches import Rectangle


def fig_fr_priorities():
    groups = [("FR-1 Accounts", 7, 2, 0), ("FR-2 Groups", 6, 1, 0), ("FR-3 1-to-1 chat", 5, 2, 1), ("FR-4 Group chat", 3, 1, 0), ("FR-5 Content types", 6, 2, 1),
              ("FR-6 Statistics", 4, 3, 0), ("FR-7 Moderation", 0, 2, 0), ("FR-8 Notifications", 1, 1, 1), ("FR-9 Multi-device, sync", 2, 1, 0), ("FR-10 AI", 1, 2, 0)]
    fig, ax = plt.subplots(figsize=(6.8, 3.6))
    for i, (n, m, s, c) in enumerate(groups):
        y = len(groups) - 1 - i
        ax.barh(y, m, color="#7F7F7F", edgecolor="#333333", lw=1.1, height=0.62)
        ax.barh(y, s, left=m, color="#E2F0D9", edgecolor="#333333", lw=1.1, height=0.62)
        ax.barh(y, c, left=m + s, color="#FFFFFF", edgecolor="#333333", lw=1.1, height=0.62, hatch="////")
        ax.text(m + s + c + 0.15, y, str(m + s + c), va="center", fontsize=7.6, fontweight="bold")
    ax.set_yticks(range(len(groups)))
    ax.set_yticklabels([g[0] for g in groups][::-1], fontsize=7.8)
    ax.set_xlabel("number of requirements (55 in total)")
    ax.set_xlim(0, 10.5)
    ax.grid(axis="x", alpha=0.25)
    from matplotlib.patches import Patch
    ax.legend(handles=[Patch(fc="#7F7F7F", ec="#333333", label="Must (35)"), Patch(fc="#E2F0D9", ec="#333333", label="Should (17)"),
                       Patch(fc="#FFFFFF", ec="#333333", hatch="////", label="Could (3)")], loc="lower right", frameon=False, fontsize=7.6)
    save(fig, "fig-ch02-fr-priorities.png")


def fig_drivers():
    fig, ax = canvas(100, 86)
    heads = [(1, "Driver (requirement)"), (36, "Characteristic"), (62, "Decision that follows")]
    for x, t in heads:
        ax.text(x, 83, t, fontsize=7.4, color=NOTE, va="center")
    rows = [
        ("$0 recurring bill\nC-8, NFR-16", "Cost", "Lambda, not ECS (D-02); no VPC (D-42);\nfree-tier databases (D-03, D-129)"),
        ("Weekly release, deploy\neach function alone\nNFR-12, NFR-13", "Deployability", "Terraform for infrastructure only (D-70);\none alias per function (D-114)"),
        ("Order, no duplicates, no\nstale permission\nNFR-4, NFR-5, FR-3.8", "Data correctness", "server-assigned seq (D-48);\nclient_msg_id (D-08); (event_id, handler) (D-56);\nmembership read locally (D-49)"),
        ("Message < 200 ms p50,\nsender not slowed by group size\nNFR-1, FR-4.4", "Performance (send path)", "ack after INSERT, then fan-out (D-07);\nAPI Gateway holds the sockets (D-02)"),
        ("Packaged apps cannot be\nforce-updated\nNFR-17, NFR-18", "Evolvability", "/v1/ in every path (D-14);\ntypes imported from contract/ (D-68);\nCORS for native shells (D-127)"),
        ("Logic testable with no\ncloud account\nNFR-19, brief item 4", "Testability", "thin handlers, ports in application/;\nlocal dev server (ADR-004)"),
        ("Four people and agents in\nparallel; course grading\nC-2, C-5", "Modularity", "layers and contract/ seam (ADR-001);\nfive rules checked in CI (D-58 to D-67)"),
    ]
    h, g = 9.0, 2.2
    for i, (d, c, m) in enumerate(rows):
        y = 78 - (i + 1) * (h + g) + g
        box(ax, 1, y, 31, h, d, fc=GREY, fs=6.6)
        box(ax, 36, y, 22, h, c, fc=GREEN, fs=7.4, bold=True)
        box(ax, 62, y, 37, h, m, fc=CREAM, fs=6.4)
        arrow(ax, 32.4, y + h / 2, 35.6, y + h / 2)
        arrow(ax, 58.4, y + h / 2, 61.6, y + h / 2)
    save(fig, "fig-ch02-drivers.png")


def fig_ranking():
    fig, ax = canvas(100, 78)
    ax.text(1, 75, "Driving (the three we protect first)", fontsize=7.6, color=NOTE, va="center")
    tops = [("1 Cost", "$0 recurring\nNFR-16, C-8"), ("2 Deployability", "weekly, independent\nNFR-12, NFR-13"), ("3 Data correctness", "order, idempotency,\nauthorisation reads")]
    w = 31
    for i, (t, d) in enumerate(tops):
        x = 1 + i * (w + 2.5)
        box(ax, x, 56, w, 16, fc=GREEN)
        ax.text(x + w / 2, 67, t, ha="center", va="center", fontsize=8.6, fontweight="bold")
        ax.text(x + w / 2, 61, d, ha="center", va="center", fontsize=6.8, linespacing=1.3)
    ax.text(1, 51, "Supporting (kept above a floor, traded against the three)", fontsize=7.6, color=NOTE, va="center")
    sup = [("Performance", "send path < 200 ms\nlive delivery 4.2 s"), ("Testability", "NFR-19"), ("Evolvability", "NFR-17, NFR-18"), ("Security", "seven layers, D-43"), ("Modularity", "ADR-001")]
    w2 = 18.2
    for i, (t, d) in enumerate(sup):
        x = 1 + i * (w2 + 1.75)
        box(ax, x, 33, w2, 14, fc=GREY)
        ax.text(x + w2 / 2, 43.2, t, ha="center", va="center", fontsize=7.6, fontweight="bold")
        ax.text(x + w2 / 2, 37.0, d, ha="center", va="center", fontsize=6.2, linespacing=1.3)
    ax.text(1, 28, "Not optimised (named on purpose)", fontsize=7.6, color=NOTE, va="center")
    nots = [("Availability", "one region; Supabase has\none instance, no failover"), ("Fault tolerance", "DLQ per queue, but chat\nand identity share a path"), ("Auditability", "admin audit table only;\nno WAF (D-45)"), ("Elasticity limit", "NFR-3 asks for 200\nconnections only")]
    w3 = 23.5
    for i, (t, d) in enumerate(nots):
        x = 1 + i * (w3 + 1.33)
        box(ax, x, 6, w3, 17, fc=WHITE, ls="--")
        ax.text(x + w3 / 2, 18, t, ha="center", va="center", fontsize=7.6, fontweight="bold")
        ax.text(x + w3 / 2, 11, d, ha="center", va="center", fontsize=6.2, linespacing=1.3)
    save(fig, "fig-ch02-ranking.png")


def fig_latency():
    items = [
        ("NFR-1 target (p50, warm)", 200, "#FFFFFF", "target"),
        ("HTTP send, warm (D-69)", 67.5, "#E2F0D9", "design figure, 55 to 80 ms"),
        ("Node cold-start penalty (D-69)", 150, "#E2F0D9", "design figure, about 150 ms"),
        ("Live delivery to recipient", 4200, "#BDBDBD", "measured, architecture vision F16"),
        ("First screen after idle (QA BUG-3)", 8000, "#BDBDBD", "observed, 6 to 10 s"),
    ]
    fig, ax = plt.subplots(figsize=(6.8, 2.9))
    for i, (n, v, c, note) in enumerate(items[::-1]):
        ax.barh(i, v, color=c, edgecolor="#333333", lw=1.2, height=0.58, hatch="////" if "target" in note and "design" not in note else None)
        ax.text(v * 1.12, i, f"{v:,.0f} ms  ({note})" if v != 67.5 else "55 to 80 ms  (design figure)", va="center", fontsize=7.0)
    ax.axvline(200, color="#333333", lw=1.1, ls="--")
    ax.set_xscale("log")
    ax.set_xlim(30, 4e5)
    ax.set_yticks(range(len(items)))
    ax.set_yticklabels([n for n, *_ in items][::-1], fontsize=7.8)
    ax.set_xlabel("time (ms, logarithmic scale)")
    ax.grid(axis="x", alpha=0.25)
    ax.set_title("Latency target and the figures we have", fontsize=8.6, loc="left")
    save(fig, "fig-ch02-latency.png")


def fig_ratings():
    rows = [("Deployability", 5, "13 functions, one alias each"), ("Cost", 5, "free tiers; no VPC, NAT, ALB"), ("Evolvability", 3, "/v1/ yes; breaking-change check absent"),
            ("Testability", 4, "offline use cases; 4 cloud-only surfaces"), ("Data correctness", 4, "seq, idempotency; BUG-2 fixed"), ("Performance", 2, "ack fast; live delivery 4.2 s"),
            ("Elasticity", 4, "Lambda per request; sockets at gateway"), ("Simplicity", 2, "3 databases, 13 functions, 4 clients"),
            ("Fault tolerance", 3, "per-queue DLQ; shared core path"), ("Availability", 2, "single region, single instances")]
    fig, ax = canvas(100, 8 + len(rows) * 7.2)
    top = 8 + len(rows) * 7.2
    ax.text(1, top - 3, "Characteristic", fontsize=7.4, color=NOTE, va="center")
    ax.text(30, top - 3, "Our rating (1 to 5)", fontsize=7.4, color=NOTE, va="center")
    ax.text(58, top - 3, "Main reason", fontsize=7.4, color=NOTE, va="center")
    for i, (n, r, why) in enumerate(rows):
        y = top - 7 - (i + 1) * 7.2 + 2
        ax.text(1, y + 2.5, n, fontsize=8, fontweight="bold", va="center")
        for k in range(5):
            ax.add_patch(Rectangle((30 + k * 5.2, y), 4.2, 5, fc="#7F7F7F" if k < r else "#FFFFFF", ec="#333333", lw=1.1))
        ax.text(58, y + 2.5, why, fontsize=6.8, va="center", style="italic")
    save(fig, "fig-ch02-ratings.png")


if __name__ == "__main__":
    for f in (fig_fr_priorities, fig_drivers, fig_ranking, fig_latency, fig_ratings):
        f()
