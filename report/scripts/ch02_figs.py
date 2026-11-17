"""Chapter 2 figures, drawn with the servant-thesis kit (see ott_kit_c123.py).
Run:  python3 report/scripts/ch02_figs.py     (needs Google Chrome)

Sources:
- requirement counts per FR group and priority: docs/requirements.md section 2 (counted from the tables; report/qa/02-factcheck.md)
- latency figures: NFR-1 (requirements.md section 3); D-69 (decisions.md) for the warm and cold-start figures;
  docs/plan/architecture-vision.md F16 and section 2 for the 4.2 s live delivery; QA report 2026-11-17, BUG-3, for the 6 to 10 s first load.
- ratings: our own judgement, justified row by row in the chapter text.
"""
import math

from ott_kit_c123 import Fig


def fig_fr_priorities():
    c = Fig(1, "Functional requirements by group and priority", "55 requirements in ten groups; Must, Should, Could as in docs/requirements.md")
    groups = [("FR-1 Accounts", 7, 2, 0), ("FR-2 Groups", 6, 1, 0), ("FR-3 1-to-1 chat", 5, 2, 1), ("FR-4 Group chat", 3, 1, 0), ("FR-5 Content types", 6, 2, 1),
              ("FR-6 Statistics", 4, 3, 0), ("FR-7 Moderation", 0, 2, 0), ("FR-8 Notifications", 1, 1, 1), ("FR-9 Catch-up", 2, 1, 0), ("FR-10 AI", 1, 2, 0)]
    x0, u, y0, step = 250, 62, 110, 40
    c.line([(x0, y0 - 14), (x0, y0 + 10 * step - 14)], "supply")
    for i, (n, m, s, k) in enumerate(groups):
        y = y0 + i * step
        c.text(x0 - 14, y + 20, n, 15, anchor="end")
        if m:
            c.bar(x0, y, m * u, 28, fill="#607d8b")
        if s:
            c.bar(x0 + m * u, y, s * u, 28, fill="#eceff1")
        if k:
            c.bar(x0 + (m + s) * u, y, k * u, 28, fill="#ffffff", pattern="p-reuse")
        c.text(x0 + (m + s + k) * u + 12, y + 21, str(m + s + k), 15, "bold", "start")
    c.legend_bars(y0 + 10 * step + 20, [("#607d8b", "", None, "Must (35)"), ("#eceff1", "", None, "Should (17)"), ("#ffffff", "", "p-reuse", "Could (3)")], [],
                  "Take-away: 31 of the 35 Must requirements belong to the six groups of the brief; FR-7 to FR-10 add four.")
    c.save_fig("fig-ch02-fr-priorities")


def fig_story_map():
    c = Fig(2, "User story map by actor", "activities across the top, requirements under each, Must above Should above Could; the service that serves each column below")
    acts = [("Get an account", "A1 Guest", [("1.1 register", "m"), ("1.2 sign in", "m"), ("1.8 refresh", "m"), ("1.4 password", "s"), ("1.7 reset", "s")], "identity"),
            ("Find people", "A2 User", [("1.3 profile", "m"), ("1.5 search", "m"), ("1.6 contacts", "m")], "identity"),
            ("Run a group", "A3 Owner", [("2.1 create", "m"), ("2.3 add", "m"), ("2.4 remove", "m"), ("2.7 roles", "m"), ("2.6 rename", "s")], "chat"),
            ("Chat", "A2 User", [("3.1 realtime", "m"), ("3.3 order", "m"), ("3.6 offline", "m"), ("3.8 no dupes", "m"), ("4.4 fast ack", "m"), ("3.7 status", "s"), ("3.4 presence", "s"), ("3.5 typing", "c")], "chat, realtime"),
            ("Share content", "A2 User", [("5.1 text", "m"), ("5.2 image", "m"), ("5.3 video", "m"), ("5.4 document", "m"), ("5.5 reaction", "m"), ("5.6 retract", "s"), ("5.7 reply", "c")], "chat"),
            ("See activity", "A2, A4", [("6.1 per day", "m"), ("6.2 DAU", "m"), ("6.3 by type", "m"), ("6.4 top groups", "s"), ("6.5 reactions", "s")], "analytics"),
            ("Get help", "A5, A2", [("9.3 catch-up", "m"), ("8.1 unread", "m"), ("10.1 AI limits", "m"), ("7.1 moderate", "s"), ("10.2 translate", "s"), ("10.3 summary", "s")], "notification, ai, moderation")]
    cw, x0 = 150, 25
    kind = {"m": "service", "s": "doc", "c": "could"}
    lane = {"m": ("MUST", 250), "s": ("SHOULD", 520), "c": ("COULD", 650)}
    for i, (act, actor, stories, srv) in enumerate(acts):
        cx = x0 + i * cw + cw / 2
        c.box(cx, 140, act, [actor], "stage", w=140, h=70, title_size=14.5, line_gap=19, tag_text="ACTIVITY")
        counts = {"m": 0, "s": 0, "c": 0}
        for lab, pr in stories:
            base = {"m": 235, "s": 505, "c": 690}[pr]
            y = base + counts[pr] * 50
            counts[pr] += 1
            c.box(cx, y, "FR-" + lab.split(" ", 1)[0], [lab.split(" ", 1)[1]], kind[pr], w=130, h=44, title_size=12.5, line_gap=15, tag=False)
        parts = [x.strip() for x in srv.split(",")]
        c.box(cx, 800, parts[0] + ("," if len(parts) > 1 else ""), parts[1:], "client", w=140, h=48 if len(parts) > 1 else 40, title_size=13, line_gap=17, tag=False)
    for y, cap in ((478, "above: Must      below: Should"), (650, "above: Should      below: Could"), (745, "above: Could      below: the service that serves the column")):
        c.line([(15, y), (1085, y)], "path")
        c.label("path", 545, y + 5, cap, plate=True, prefix=False)
    c.legend_block(850, [("service", "Must requirement", "MUST"), ("doc", "Should requirement", "SHOULD"), ("could", "Could requirement", "COULD"), ("stage", "Activity", "ACTIVITY"), ("client", "Serving service", "SERVICE")], ["path"],
                   "Take-away: the account, group, chat and content columns carry the Must requirements; chat and identity serve most of them.")
    c.save_fig("fig-ch02-story-map")


def fig_ranking():
    c = Fig(3, "Ranking of the characteristics", "the three we protect first, the ones we keep above a floor, and the ones we left out")
    c.group(15, 100, 1085, 250, "Driving: protected first")
    tops = [("1 Cost", ["$0 recurring", "NFR-16, C-8"]), ("2 Deployability", ["weekly, independent", "NFR-12, NFR-13"]), ("3 Data correctness", ["order, idempotency,", "local authorisation reads"])]
    for i, (t, l) in enumerate(tops):
        c.box(190 + i * 360, 172, t, l, "service", w=300, h=86, title_size=17, tag_text="DRIVING")
    c.group(15, 290, 1085, 440, "Supporting: kept above a floor")
    sup = [("Performance", ["send path fast;", "live delivery 4.2 s"]), ("Testability", ["NFR-19"]), ("Evolvability", ["NFR-17, NFR-18"]), ("Security", ["seven layers, D-43"]), ("Modularity", ["ADR-001"])]
    for i, (t, l) in enumerate(sup):
        c.box(125 + i * 212, 362, t, l, "stage", w=190, h=84, title_size=15, tag_text="SUPPORTING")
    c.group(15, 480, 1085, 640, "Not optimised: named here")
    nots = [("Availability", ["one region; one Supabase", "instance, no failover"]), ("Fault tolerance", ["DLQ per queue; shared", "core path"]), ("Auditability", ["admin audit table;", "no WAF (D-45)"]), ("Scale beyond demo", ["NFR-3 asks for 200", "connections"])]
    for i, (t, l) in enumerate(nots):
        c.box(148 + i * 268, 565, t, l, "doc", w=250, h=84, title_size=15, tag_text="NOT OPTIMISED")
    c.legend_block(670, [("service", "Driving characteristic", "DRIVING"), ("stage", "Supporting characteristic", "SUPPORTING"), ("doc", "Left out", "NOT OPTIMISED")], [],
                   "Take-away: we protect cost, deployability and data correctness first, and we state what that cost us.")
    c.save_fig("fig-ch02-ranking")


def fig_latency():
    c = Fig(4, "Latency target and the figures we have", "NFR-1 asks for 200 ms at the median; the live delivery path is about 21 times slower")
    lo, k = math.log10(30), 235.0
    x0 = 330
    X = lambda v: x0 + (math.log10(v) - lo) * k
    items = [("NFR-1 target, p50 warm", 200, "target", "200 ms"),
             ("HTTP send, warm (D-69)", 80, "design", "55 to 80 ms"),
             ("Node cold-start penalty (D-69)", 150, "design", "about 150 ms"),
             ("Live delivery to the recipient", 4200, "measured", "4,200 ms (architecture vision, F16)"),
             ("First screen after idle (QA BUG-3)", 8000, "measured", "6 to 10 s observed")]
    for v, lab in ((100, "100 ms"), (1000, "1 s"), (10000, "10 s")):
        c.line([(X(v), 118), (X(v), 400)], "supply")
        c.text(X(v), 420, lab, 14, anchor="middle")
    for i, (n, v, kind, lab) in enumerate(items):
        y = 140 + i * 50
        c.text(x0 - 14, y + 21, n, 14.5, anchor="end")
        if kind == "target":
            c.bar(x0, y, X(v) - x0, 30, fill="#ffffff", dash="6,4")
        elif kind == "design":
            c.bar(x0, y, X(v) - x0, 30, fill="#eceff1", pattern="p-store")
        else:
            c.bar(x0, y, X(v) - x0, 30, fill="#607d8b")
        c.text(X(v) + 10, y + 21, lab, 14, anchor="start")
    c.legend_bars(460, [("#ffffff", "6,4", None, "target"), ("#eceff1", "", "p-store", "design-time figure"), ("#607d8b", "", None, "measured or observed")], [("supply", "tick line, logarithmic scale")],
                  "Take-away: the send path meets its design figure, but a message reaches the other phone after about 4 seconds, 21 times the target.")
    c.save_fig("fig-ch02-latency")


def fig_ratings():
    c = Fig(5, "Our rating of the characteristics", "1 to 5 points; our own judgement, reasons given in the chapter")
    rows = [("Deployability", 5, "13 functions, one alias each"), ("Cost", 5, "free tiers; no VPC, NAT or ALB"), ("Testability", 4, "offline use cases; four cloud-only surfaces"),
            ("Data correctness", 4, "seq, idempotency, local membership"), ("Elasticity", 4, "Lambda per request; gateway holds sockets"), ("Evolvability", 3, "/v1/ yes; no breaking-change check"),
            ("Fault tolerance", 3, "per-queue DLQ; shared core path"), ("Performance", 2, "fast ack; live delivery 4.2 s"),
            ("Simplicity", 2, "3 databases, 13 functions, 4 clients"), ("Availability", 2, "one region, single instances")]
    c.text(44, 100, "Characteristic", 15, "bold", "start", "#455a64")
    c.text(300, 100, "Rating", 15, "bold", "start", "#455a64")
    c.text(520, 100, "Main reason", 15, "bold", "start", "#455a64")
    for i, (n, r, why) in enumerate(rows):
        y = 125 + i * 42
        c.text(44, y + 22, n, 16, "bold", "start")
        for j in range(5):
            c.bar(300 + j * 40, y, 32, 28, fill="#607d8b" if j < r else "#ffffff", sw=1.8)
        c.text(520, y + 22, why, 15, "normal", "start", "#37474f", "italic")
    c.legend_bars(125 + 10 * 42 + 20, [("#607d8b", "", None, "a point earned"), ("#ffffff", "", None, "a point not earned")], [],
                  "Take-away: cost and deployability are strongest; performance, simplicity and availability are weakest, and two of them are conscious choices.")
    c.save_fig("fig-ch02-ratings")


if __name__ == "__main__":
    for f in (fig_fr_priorities, fig_story_map, fig_ranking, fig_latency, fig_ratings):
        f()
