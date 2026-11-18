"""Condensed report, Chapter 7 figure: the architecture vision with what is built on main today.
Run:  cd report/scripts && CHROME=/usr/bin/google-chrome python3 brief_ch7_figs.py
Out:  report/figures/fig-b7-vision.png

Sources: docs/plan/architecture-vision.md (stages, cumulative cost, section 11); built slices on main:
scripts/deploy-service.sh (verified deploy, alias rollback; F1), D-148 (rate limiting; Stage 3 throttling),
D-130/D-145 (outbox), D-151 (daily backups, make db-restore-drill; Stage 4 T4). Not built: tests/load (F4),
X-Ray and AWS Budgets (F6, F7; grep terraform), alarm_actions = [] (F7), Cognito (Stage 1), AppSync (Stage 2).
"""
from ott_kit_c123 import Fig


def fig_vision():
    c = Fig(1, "The architecture vision and what is built", "each stage is a complete system; cost is cumulative per month (docs/plan/architecture-vision.md, estimates)")
    stages = [
        ("0 today", ["deployed system", "about $0.50"], "service", "BUILT"),
        ("0.5 foundation", ["verified deploy built;", "no k6, X-Ray, Budgets"], "client", "PARTLY BUILT"),
        ("1 HA", ["Cognito + Neon,", "standby region, $3-5"], "stage", "PLAN"),
        ("2 realtime", ["managed pub/sub,", "aims at NFR-1, $3-5"], "stage", "PLAN"),
        ("3 security", ["rate limits built;", "secrets, roles open"], "client", "PARTLY BUILT"),
        ("4 fault tolerance", ["outbox, backups,", "drill; alarms open"], "client", "PARTLY BUILT"),
        ("5 operate", ["SLOs, triggers,", "$4-6"], "stage", "PLAN"),
        ("6 compute", ["ECS Fargate, only", "if triggered, $24-26"], "external", "IF TRIGGERED"),
    ]
    for i, (t, l, k, tg) in enumerate(stages):
        col, row = i % 4, i // 4
        x, y = 150 + col * 265, 185 + row * 190
        c.box(x, y, t, l, k, w=220, h=110, title_size=16, tag_text=tg)
        if col < 3:
            c.edge("path", [(x + 112, y), (x + 153, y)])
    c.edge("path", [(945, 242), (945, 280), (150, 280), (150, 318)])
    c.note(548, 272, "the second row starts after the first row is done", 14, anchor="middle")
    c.legend_block(470, [("service", "built and deployed", "BUILT"), ("client", "some items built", "PARTLY BUILT"),
                         ("stage", "planned, not built", "PLAN"), ("external", "only on a measured trigger", "IF TRIGGERED")],
                   [("path", "next stage, only after the gate of Stage 0.5")],
                   "Take-away: slices of three stages are built; the gate itself (load test, tracing, budgets) is not.")
    c.save_fig("fig-b7-vision")


if __name__ == "__main__":
    fig_vision()
