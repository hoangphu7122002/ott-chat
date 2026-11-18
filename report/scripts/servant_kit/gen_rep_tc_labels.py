"""Report fig (Technology choices): the eight choices, each colored by how its rationale is known
(recorded in the repository, forced by an outside constraint, or tried and removed)."""
from rep_kit import Rep, MIN, OUT

W, H = 1000, 540
c = Rep(W, H)
STY = {"recorded": ("#e8f5e9", "#2e7d32"), "forced": ("#fff3e0", "#e65100"), "removed": ("#eceff1", "#78909c")}
# second channel: border style (solid / dashed / dotted)
DASH = {"recorded": "", "forced": "12,7", "removed": "2,7"}
tiles = [("Coding harness", "Claude Agent SDK", ["recorded"]),
         ("Board and trigger", "Projects + org webhook", ["forced", "recorded"]),
         ("Compute", "Fargate Spot", ["recorded"]),
         ("Webhook front door", "API Gateway + Lambda", ["forced"]),
         ("Secrets", "SSM Parameter Store", ["recorded"]),
         ("Infrastructure as code", "Terraform", ["recorded"]),
         ("Durable execution", "DBOS, removed 7 Jul", ["removed"]),
         ("Local target", "tmux panes + JSON files", ["recorded"])]
TW, TH = 475, 92
for i, (area, tech, labs) in enumerate(tiles):
    x0 = 20 + (i % 2) * (TW + 10)
    y0 = 15 + (i // 2) * (TH + 12)
    f, s = STY[labs[0]]
    c.raw(f'<rect x="{x0}" y="{y0}" width="{TW}" height="{TH}" rx="10" fill="{f}" stroke="{s}" stroke-width="2.4"' + (f' stroke-dasharray="{DASH[labs[0]]}" stroke-linecap="round"' if DASH[labs[0]] else "") + '/>')
    c.text(x0 + 18, y0 + 38, area, 22, "bold", "start")
    c.text(x0 + 18, y0 + 70, tech, MIN, anchor="start", color="#37474f")
    for k, lab in enumerate(labs):
        pf, ps = STY[lab]
        c.pill(x0 + TW - 70, y0 + 28 + k * 35, lab, "#ffffff", ps, ps, size=MIN, w=116)
# legend
for k, l in enumerate(["recorded: the repository states the reason",
                        "forced: an outside constraint left no real choice",
                        "removed: tried, then taken out of the design"]):
    kind = l.split(":")[0]; f, s_ = STY[kind]
    c.raw(f'<rect x="22" y="{458 + k * 28 - 17}" width="44" height="20" rx="5" fill="{f}" stroke="{s_}" stroke-width="2.4"'
          + (f' stroke-dasharray="{DASH[kind]}" stroke-linecap="round"' if DASH[kind] else "") + '/>')
    c.text(78, 458 + k * 28, l, MIN, anchor="start", color="#37474f")
c.save("rep-tc-labels.svg", OUT + "rep-tc-labels.png")
