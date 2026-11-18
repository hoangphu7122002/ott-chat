"""Condensed report, Chapter 2 figure: ranking of the architecture characteristics.
Run:  cd report/scripts && CHROME=/usr/bin/google-chrome python3 brief_ch2_figs.py
Out:  report/figures/fig-b2-ranking.png

Sources: docs/requirements.md sections 3-4 (NFR, C-n); docs/course/MAPPING.md section 1 (characteristics,
"explicitly not optimised"); docs/decisions.md D-02, D-42, D-45, D-48, D-49, D-56, D-114, D-141, D-148, D-151;
report/qa/qa-run-2026-11-18.md (NFR-1 p50 about 570-600 ms, client-measured).
"""
from ott_kit_c123 import Fig


def fig_ranking():
    c = Fig(1, "Ranking of the characteristics", "the three we protect first, the ones we keep above a floor, and the ones we consciously left out")
    c.group(15, 100, 1085, 250, "Driving: protected first")
    tops = [("1 Cost", ["$0 recurring", "NFR-16, C-8"]), ("2 Deployability", ["weekly, per function", "NFR-12, NFR-13"]),
            ("3 Data correctness", ["order, no duplicates,", "local authorisation reads"])]
    for i, (t, l) in enumerate(tops):
        c.box(190 + i * 360, 172, t, l, "service", w=300, h=86, title_size=17, tag_text="DRIVING")
    c.group(15, 290, 1085, 440, "Supporting: kept above a floor")
    sup = [("Performance", ["fast ack; delivery", "p50 570-600 ms"]), ("Testability", ["NFR-19, fakes,", "local stack"]),
           ("Evolvability", ["/v1/ paths,", "NFR-17, NFR-18"]), ("Security", ["JWT, IAM per fn,", "rate limits"]),
           ("Modularity", ["layers, contract/", "ADR-001"]), ("Fault tolerance", ["DLQ per queue,", "outbox, backups"])]
    for i, (t, l) in enumerate(sup):
        c.box(105 + i * 178, 362, t, l, "stage", w=166, h=84, title_size=15, tag_text="SUPPORTING")
    c.group(15, 480, 1085, 640, "Not optimised: named here")
    nots = [("Availability", ["one region, dev only,", "one Supabase instance"]), ("Observability", ["no X-Ray; alarms", "notify nobody"]),
            ("Auditability", ["two audit tables,", "no trail beyond them"]), ("Scale beyond demo", ["NFR-3 asks for 200", "connections; no load test"])]
    for i, (t, l) in enumerate(nots):
        c.box(148 + i * 268, 565, t, l, "doc", w=250, h=84, title_size=15, tag_text="NOT OPTIMISED")
    c.legend_block(670, [("service", "Driving characteristic", "DRIVING"), ("stage", "Supporting characteristic", "SUPPORTING"), ("doc", "Left out", "NOT OPTIMISED")], [],
                   "Take-away: we protect cost, deployability and data correctness first, and we state what that cost us.")
    c.save_fig("fig-b2-ranking")


if __name__ == "__main__":
    fig_ranking()
