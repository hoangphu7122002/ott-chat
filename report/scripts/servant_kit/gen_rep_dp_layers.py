"""Report fig (Design philosophy): the four layers, the three ports on core and their adapters,
and the import direction enforced by test_layer_boundaries.py."""
from rep_kit import Rep, MIN, ACCENT, OUT

W, H = 1000, 500
c = Rep(W, H)
PY = [205, 295, 385]                       # port rows
c.card(85, 295, 130, 90, "apps", [], "rule", ts=23)
c.card(270, 295, 160, 90, "usecases", [], "rule", ts=23)
# core with its ports
c.raw('<rect x="400" y="80" width="210" height="360" rx="10" fill="#e3f2fd" stroke="#1565c0" stroke-width="2.4"/>')
c.text(505, 118, "core", 23, "bold")
c.text(505, 146, "no I/O, three ports", MIN, color="#37474f")
for y, p in zip(PY, ["Issue", "Task launcher", "Claude runner"]):
    c.card(505, y, 180, 46, None, [p], "rule", fill="#ffffff", rx=23)
# adapters
c.raw('<rect x="720" y="80" width="260" height="360" rx="10" fill="#f7f8fa" stroke="#90a4ae" stroke-width="1.8"/>')
c.text(850, 118, "adapters", 23, "bold")
for y, l in zip(PY, [["GitHub", "local JSON files"], ["tmux", "ECS"], ["Agent SDK", "test fake"]]):
    c.card(850, y, 220, 76, None, l, "rule")
# allowed imports: inward only
c.edge("path", [(150, 295), (188, 295)])
c.edge("path", [(350, 295), (398, 295)])
for y in PY:
    c.edge("path", [(740, y), (597, y)])
# forbidden import
c.raw(f'<path d="M850,80 L850,40 L270,40 L270,248" fill="none" stroke="{ACCENT}" stroke-width="2.6" stroke-dasharray="8,6"/>')
c.raw(f'<circle cx="560" cy="40" r="16" fill="#ffffff" stroke="{ACCENT}" stroke-width="3"/>')
c.raw(f'<path d="M552,32 L568,48 M568,32 L552,48" stroke="{ACCENT}" stroke-width="3.4"/>')
c.label(588, 47, "adapters never import usecases", MIN, ACCENT, bold=True, anchor="start")
# legend
c.edge("path", [(30, 475), (90, 475)])
c.text(102, 482, "allowed import (inward only), checked by test_layer_boundaries.py", MIN, anchor="start", color="#37474f")
c.save("rep-dp-layers.svg", OUT + "rep-dp-layers.png")
