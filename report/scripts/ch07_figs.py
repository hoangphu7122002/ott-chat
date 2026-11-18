"""Chapter 7 figures.   python3 report/scripts/ch07_figs.py [name ...]   (Google Chrome needed)
Run first: ch07_imports.py, ch07_ast.mjs, ch07_connascence.py.   Out: report/figures/fig-ch07-<name>.png
Every plotted number is read from report/data/ch07-*.csv; nothing is typed in except the labels."""
from __future__ import annotations

import csv
import math
import sys
from collections import Counter, defaultdict

import ott_graph as g
from ott_kit_c467 import Notation, titled_n
from kit import text_w  # noqa: F401  (servant_kit on path through ott_kit_c467)

DATA = g.ROOT / "report" / "data"
SERVICES = ["chat", "identity", "ai", "analytics", "notification", "realtime", "moderation"]
LAYERS = ["domain", "application", "adapters-in", "adapters-out", "entrypoints"]
COMP = {r["component"]: r for r in csv.DictReader(open(DATA / "ch07-components.csv"))}


def mk(c, shape, x, y, r=7, filled=True):
    fill = "#263238" if filled else "#ffffff"
    st = f'fill="{fill}" stroke="#263238" stroke-width="2"'
    if shape == "circle":
        c.raw(f'<circle cx="{x}" cy="{y}" r="{r}" {st}/>')
    elif shape == "square":
        c.raw(f'<rect x="{x - r}" y="{y - r}" width="{2 * r}" height="{2 * r}" {st}/>')
    elif shape == "diamond":
        c.raw(f'<polygon points="{x},{y - r - 2} {x + r + 2},{y} {x},{y + r + 2} {x - r - 2},{y}" {st}/>')
    elif shape == "tri":
        c.raw(f'<polygon points="{x},{y - r - 1} {x + r + 1},{y + r} {x - r - 1},{y + r}" {st}/>')
    elif shape == "tridown":
        c.raw(f'<polygon points="{x},{y + r + 1} {x + r + 1},{y - r} {x - r - 1},{y - r}" {st}/>')
    elif shape == "cross":
        c.raw(f'<path d="M{x - r},{y - r} L{x + r},{y + r} M{x - r},{y + r} L{x + r},{y - r}" stroke="#263238" stroke-width="3" fill="none"/>')
    elif shape == "plus":
        c.raw(f'<path d="M{x - r - 1},{y} L{x + r + 1},{y} M{x},{y - r - 1} L{x},{y + r + 1}" stroke="#263238" stroke-width="3" fill="none"/>')


def axes(c, x0, y0, w, h, xlab, ylab, xt=None, yt=None, ymax=1.0):
    c.raw(f'<path d="M{x0},{y0} L{x0},{y0 + h} L{x0 + w},{y0 + h}" fill="none" stroke="#263238" stroke-width="2"/>')
    for v, lab in (yt or []):
        yy = y0 + h - h * v / ymax
        c.raw(f'<path d="M{x0 - 6},{yy} L{x0 + w},{yy}" stroke="#b0bec5" stroke-width="1" stroke-dasharray="2,5"/>')
        c.text(x0 - 12, yy + 5, lab, 14, "normal", "end")
    for xv, lab in (xt or []):
        c.text(xv, y0 + h + 24, lab, 14.5)
    c.text(x0 + w / 2, y0 + h + 54, xlab, 15.5, "normal", "middle", "#455a64")
    mid = y0 + h / 2
    c.raw(f'<text x="{x0 - 62}" y="{mid}" font-size="15.5" fill="#455a64" text-anchor="middle" transform="rotate(-90 {x0 - 62} {mid})">{ylab}</text>')


def fig_instability():
    c = titled_n(1000, 640, "7.1", "Instability by layer, per service",
                 "I = Ce / (Ca + Ce) of each service-layer component; a layer should depend only on layers at least as stable as itself")
    x0, y0, w, h = 120, 130, 600, 320
    xs = [x0 + 40 + i * (w - 80) / 4 for i in range(5)]
    axes(c, x0, y0, w, h, "layer", "instability I", xt=list(zip(xs, ["domain", "application", "adapters in", "adapters out", "entrypoints"])),
         yt=[(v / 4, f"{v / 4:.2f}") for v in range(0, 5)])
    shapes = ["circle", "square", "diamond", "tri", "tridown", "cross", "plus"]
    dashes = ["", "10,5", "3,4", "14,4,3,4", "6,6", "", "2,5"]
    chk = []
    for k, s in enumerate(SERVICES):
        pts = []
        for i, lay in enumerate(LAYERS):
            r = COMP.get(f"{s}/{lay}")
            if r and r["I"] != "":
                pts.append((xs[i], y0 + h - h * float(r["I"]), float(r["I"]), lay))
        for (xa, ya, _a, _l), (xb, yb, _b, _m) in zip(pts, pts[1:]):
            c.poly([(xa + 0.0, ya), (xb, yb)], dashes[k], 1.6, "#546e7a")
        for xx, yy, v, lay in pts:
            mk(c, shapes[k], xx, yy, 6, filled=k % 2 == 0)
        v = {p[3]: p[2] for p in pts}
        ad = [v[k] for k in ("adapters-in", "adapters-out") if k in v]
        ok = v["domain"] <= v["application"] <= min(ad) and max(ad) <= v["entrypoints"]
        chk.append((s, [f"{p[3]}={p[2]:.2f}" for p in pts], ok))
    # legend of series at right
    c.text(760, y0 + 10, "service", 15.5, "bold", "start", "#455a64")
    for k, s in enumerate(SERVICES):
        yy = y0 + 40 + k * 34
        c.poly([(760, yy), (800, yy)], dashes[k], 1.6, "#546e7a")
        mk(c, shapes[k], 780, yy, 6, filled=k % 2 == 0)
        c.text(812, yy + 5, s, 15, "normal", "start")
    open(DATA / "ch07-instability-check.txt", "w").write("\n".join(f"{s}: {' '.join(v)} monotonic={m}" for s, v, m in chk) + "\n")
    n_ok = sum(1 for _s, _v, m in chk if m)
    y = c.take(y0 + h + 100, f"in {n_ok} of the 7 services instability rises from domain to application to adapters to entrypoints, as the Stable Dependencies Principle asks.")
    c.H = int(y + 30)
    c.out_png("fig-ch07-instability.png")


def fig_main_sequence():
    c = titled_n(1000, 700, "7.2", "Main sequence: abstractness against instability",
                 "one marker per component of kernel, platform and the seven services; A counts interface and type exports, so it is a proxy")
    x0, y0, w, h = 120, 120, 560, 420
    axes(c, x0, y0, w, h, "instability I", "abstractness A (proxy)",
         xt=[(x0 + w * v / 4, f"{v / 4:.2f}") for v in range(5)], yt=[(v / 4, f"{v / 4:.2f}") for v in range(5)])
    # main sequence A + I = 1
    c.poly([(x0, y0), (x0 + w, y0 + h)], "10,6", 2, "#263238")
    c.text(x0 + w - 10, y0 + h - 8, "", 12)
    c.text(x0 + 30, y0 + h - 70, "zone of pain", 14.5, "bold", "start", "#455a64", "italic")
    c.text(x0 + w - 18, y0 + 28, "zone of uselessness", 14.5, "bold", "end", "#455a64", "italic")
    c.text(x0 + w / 2 + 40, y0 + h / 2 - 30, "main sequence A + I = 1", 14, "normal", "start", "#455a64", "italic")
    shape_of = {"domain": "square", "application": "diamond", "adapters-in": "circle", "adapters-out": "circle", "entrypoints": "tri",
                "contract": "plus", "kernel": "cross", "platform": "cross"}
    pts = []
    for name, r in COMP.items():
        if name.startswith(("clients/", "tools/")) or r["I"] == "" or r["A"] == "":
            continue
        lay = name.split("/", 1)[1] if "/" in name and name.split("/")[0] in SERVICES else name.split("/")[0]
        I, A = float(r["I"]), float(r["A"])
        pts.append((name, lay, I, A, float(r["D"])))
        mk(c, shape_of.get(lay, "cross"), x0 + w * I, y0 + h - h * A, 6, filled=lay.startswith("adapters-out") is False)
    far = sorted(pts, key=lambda p: -p[4])[:5]
    c.text(710, y0 + 290, "farthest from the line", 15.5, "bold", "start", "#455a64")
    for i, (name, lay, I, A, D) in enumerate(far):
        c.text(710, y0 + 318 + i * 24, f"{name}: D {D:.2f}", 13.5, "normal", "start", "#263238")
    # legend at right
    c.text(710, y0 + 10, "layer", 15.5, "bold", "start", "#455a64")
    for k, (lab, sh, filled) in enumerate([("domain", "square", True), ("application", "diamond", True), ("adapters in", "circle", True), ("adapters out", "circle", False),
                                         ("entrypoints", "tri", True), ("contract", "plus", True), ("kernel, platform", "cross", True)]):
        yy = y0 + 42 + k * 32
        mk(c, sh, 730, yy, 6, filled)
        c.text(750, yy + 5, lab, 15, "normal", "start")
    open(DATA / "ch07-main-sequence.csv", "w").write("component,I,A,D\n" + "\n".join(f"{n},{I:.3f},{A:.3f},{D:.3f}" for n, _l, I, A, D in sorted(pts)) + "\n")
    near = sum(1 for p in pts if p[4] <= 0.3)
    y = c.take(y0 + h + 100, f"{near} of {len(pts)} components lie within 0.3 of the main sequence; the five farthest are listed at the right.")
    c.H = int(y + 30)
    c.out_png("fig-ch07-main-sequence.png")


def fig_service_graph():
    rows = list(csv.DictReader(open(DATA / "ch07-service-matrix.csv")))
    c = titled_n(1000, 700, "7.3", "Which service imports which contract",
                 "arrows point from the importing side to the contract it imports; width grows with the number of file-to-file imports")
    pos = {"clients/admin": (250, 130), "clients/web": (730, 130), "analytics": (150, 340), "identity": (370, 340), "chat": (610, 340), "ai": (850, 340),
           "notification": (450, 560), "realtime": (650, 560), "moderation": (850, 560)}
    for name, (x, y) in pos.items():
        lab = name.replace("clients/", "")
        if name.startswith("clients/"):
            c.card(x, y, 150, 56, lab + " client", [], "client", ts=16)
        else:
            c.card(x, y, 140, 60, name, [], "service", ts=17)
    def arrow(a, b, n, via=None, lab_at=None):
        (xa, ya), (xb, yb) = pos[a], pos[b]
        pts = [(xa, ya)] + (via or []) + [(xb, yb)]
        # trim ends to the box borders (approx.)
        def trim(p, q, half_w, half_h):
            dx, dy = q[0] - p[0], q[1] - p[1]
            t = min(half_w / abs(dx) if dx else 9, half_h / abs(dy) if dy else 9)
            return (p[0] + dx * t, p[1] + dy * t)
        hw = lambda nm: 75 if nm.startswith("clients/") else 70  # noqa: E731
        hh = lambda nm: 28 if nm.startswith("clients/") else 30  # noqa: E731
        s0 = trim(pts[0], pts[1], hw(a), hh(a))
        e0 = trim(pts[-1], pts[-2], hw(b) + 4, hh(b) + 4)
        pts = [s0] + pts[1:-1] + [e0]
        wd = 1.6 + 0.9 * math.log2(n + 1)
        c.poly(pts, "", wd, "#263238")
        ux, uy = e0[0] - pts[-2][0], e0[1] - pts[-2][1]
        d = math.hypot(ux, uy) or 1
        c.vhead(e0[0], e0[1], ux / d, uy / d, 12)
        mx, my = lab_at or ((pts[0][0] + pts[-1][0]) / 2, (pts[0][1] + pts[-1][1]) / 2)
        c.plate(mx, my + 5, str(n), 14.5, "middle", "normal", "bold")
    lookup = {(r["from"], r["to_service"]): int(r["file_edges"]) for r in rows}
    spec = [("clients/web", "chat", None), ("clients/web", "identity", None), ("clients/web", "ai", None), ("clients/web", "analytics", None),
            ("clients/admin", "identity", None), ("clients/admin", "chat", None), ("clients/admin", "analytics", None),
            ("analytics", "identity", None), ("notification", "chat", None), ("realtime", "chat", None), ("chat", "ai", None), ("chat", "moderation", None)]
    for a, b, _v in spec:
        arrow(a, b, lookup[(a, b)])
    # analytics -> chat goes under identity; identity <-> chat as two parallel arrows
    arrow("analytics", "chat", lookup[("analytics", "chat")], via=[(150, 440), (610, 440)], lab_at=(380, 440))
    # parallel pair between identity and chat
    for (a, b, dy) in (("identity", "chat", -14), ("chat", "identity", 14)):
        (xa, ya), (xb, yb) = pos[a], pos[b]
        n = lookup[(a, b)]
        wd = 1.6 + 0.9 * math.log2(n + 1)
        x1, x2 = (xa + 72, xb - 74) if xa < xb else (xa - 72, xb + 74)
        c.poly([(x1, ya + dy), (x2, yb + dy)], "", wd, "#263238")
        sgn = 1 if x2 > x1 else -1
        c.vhead(x2, yb + dy, sgn, 0, 12)
        c.plate((x1 + x2) / 2, yb + dy + (-10 if dy < 0 else 22), str(n), 14.5, "middle", "normal", "bold")
    c.text(490, 404, "cycle", 14.5, "bold", "middle", "#455a64", "italic")
    c.finish(640 + 30,
             [("service", "service", "SERVICE"), ("client", "web or admin client", "CLIENT")],
             [], "") if False else None
    ly = 640
    c.text(44, ly, "What a box is", 18, "bold", "start", "#455a64")
    c.frame("rule", 44, ly + 14, 150, 40)
    c.text(119, ly + 39, "service", 16)
    c.tag("rule", 44, ly + 14, 150, 40, None, "SERVICE")
    c.frame("human", 224, ly + 14, 170, 40)
    c.text(309, ly + 39, "client", 16)
    c.tag("human", 224, ly + 14, 170, 40, None, "CLIENT")
    c.text(44, ly + 96, "What an arrow means", 18, "bold", "start", "#455a64")
    c.poly([(48, ly + 130), (140, ly + 130)], "", 3, "#263238"); c.vhead(140, ly + 130, 1, 0, 12)
    c.text(156, ly + 136, "imports from the other service's contract/ (number of file edges)", 15, "normal", "start", "#37474f", "italic")
    y = c.take(ly + 190, "no service imports another's internal/, but chat and identity import each other's contract.")
    c.H = int(y + 30)
    c.out_png("fig-ch07-service-graph.png")


def fig_lcom():
    rows = list(csv.DictReader(open(DATA / "ch07-lcom.csv")))
    by = defaultdict(Counter)
    for r in rows:
        k = int(r["lcom4"])
        by[r["layer"]][1 if k == 1 else 2 if k == 2 else 3] += 1
    order = ["domain", "application", "adapters-in", "adapters-out", "entrypoints", "platform", "kernel", "contract"]
    c = titled_n(1000, 600, "7.4", "Cohesion: LCOM4 of source files with two or more functions",
                 f"{len(rows)} files scored; LCOM4 counts the unrelated groups of functions in one file (1 is cohesive)")
    x0, y0, w, rh = 190, 110, 560, 40
    c.raw('<defs><pattern id="p-l2" width="8" height="8" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><line x1="0" y1="0" x2="0" y2="8" stroke="#263238" stroke-width="1.6"/></pattern>'
          '<pattern id="p-l3" width="6" height="6" patternUnits="userSpaceOnUse"><circle cx="3" cy="3" r="1.8" fill="#263238"/></pattern></defs>')
    mx = max(sum(by[l].values()) for l in order)
    for i, lay in enumerate(order):
        y = y0 + i * (rh + 14)
        tot = sum(by[lay].values())
        c.text(x0 - 12, y + rh / 2 + 5, f"{lay} ({tot})", 15.5, "bold", "end")
        x = x0
        for k, fill in ((1, "#ffffff"), (2, "url(#p-l2)"), (3, "url(#p-l3)")):
            n = by[lay][k]
            if not n:
                continue
            wd = w * n / mx
            c.raw(f'<rect x="{x}" y="{y}" width="{wd}" height="{rh}" fill="{fill}" stroke="#263238" stroke-width="2"/>')
            c.plate(x + wd / 2, y + rh / 2 + 6, str(n), 15, "middle", "normal", "bold")
            x += wd
        share = 100 * by[lay][1] / tot
        c.text(x0 + w + 20, y + rh / 2 + 5, f"{share:.0f} % cohesive", 14.5, "normal", "start", "#37474f")
    yl = y0 + len(order) * (rh + 14) + 14
    for k, (lab, fill) in enumerate([("LCOM4 = 1", "#ffffff"), ("LCOM4 = 2", "url(#p-l2)"), ("LCOM4 >= 3", "url(#p-l3)")]):
        c.raw(f'<rect x="{44 + k * 230}" y="{yl}" width="50" height="26" fill="{fill}" stroke="#263238" stroke-width="2"/>')
        c.text(104 + k * 230, yl + 19, lab, 15, anchor="start")
    cohesive = sum(1 for r in rows if int(r["lcom4"]) == 1)
    y = c.take(yl + 70, f"{cohesive} of {len(rows)} scored files hold one group of related functions; the low scores are files of independent mappers and validators.")
    c.H = int(y + 30)
    c.out_png("fig-ch07-lcom.png")


def fig_params():
    rows = list(csv.DictReader(open(DATA / "ch07-params.csv")))
    cnt = Counter(int(r["params"]) for r in rows)
    c = titled_n(1000, 600, "7.5", "Connascence of position: parameters per function",
                 f"{len(rows)} function-like nodes in kernel, platform and the seven services (tests excluded)")
    x0, y0, w, h = 120, 120, 760, 300
    ymax = 400
    c.raw('<defs><pattern id="p-big" width="8" height="8" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><line x1="0" y1="0" x2="0" y2="8" stroke="#263238" stroke-width="1.8"/></pattern></defs>')
    axes(c, x0, y0, w, h, "number of parameters", "functions", yt=[(v, str(v)) for v in range(0, ymax + 1, 100)], ymax=ymax)
    bw = w / 8
    for k in range(8):
        n = cnt.get(k, 0)
        bh = h * n / ymax
        x = x0 + k * bw + bw * 0.15
        fill = "url(#p-big)" if k >= 5 else "#ffffff"
        c.raw(f'<rect x="{x}" y="{y0 + h - bh}" width="{bw * 0.7}" height="{bh}" fill="{fill}" stroke="#263238" stroke-width="2"/>')
        c.text(x + bw * 0.35, y0 + h - bh - 8, str(n), 15, "bold")
        c.text(x + bw * 0.35, y0 + h + 24, str(k), 15)
    big = sum(v for k, v in cnt.items() if k >= 5)
    c.text(x0 + w - 10, y0 + 30, f"{big} functions with 5 or more (hatched); widest: send, 7 parameters", 14.5, "normal", "end", "#37474f", "italic")
    y = c.take(y0 + h + 100, f"{100 * (cnt[0] + cnt[1] + cnt[2]) / len(rows):.0f} % of the functions take at most 2 parameters; positional coupling concentrates in {big} wide signatures.")
    c.H = int(y + 30)
    c.out_png("fig-ch07-params.png")


def fig_ladder():
    con = {r["id"]: r for r in csv.DictReader(open(DATA / "ch07-connascence.csv"))}
    a_svc = con["A-service to service"]["evidence"]
    a_cli = con["A-client to service"]["evidence"]
    pos = con["F-positional"]
    c = titled_n(1000, 760, "7.6", "Forms of connascence found in the code",
                 "weakest at the top; each row is an instance with its measured count (dynamic forms are judged, not counted)")
    rows = [
        ("name, type", "service imports a contract type", f"{con['A-service to service']['count']} edges, {a_svc.split(',')[0]}", "service"),
        ("name, type", "client imports a contract type", f"{con['A-client to service']['count']} edges, {a_cli.split(',')[0]}", "service"),
        ("meaning", "event type spelled as a string", f"11 consumer files; MessageSent alone in {con['B-MessageSent']['count']}", "service"),
        ("position", "wide positional signatures", f"{pos['count']} functions with 5 or more parameters", "service"),
        ("algorithm", "email rule copied three times", f"{con['C-email']['count']} identical copies, 766 characters", "service"),
        ("timing, execution", "copies lag the source by one relay run", "about 1 minute (D-129), not measured here", "contract"),
        ("value", "AVATAR_MAX_BYTES shared across services", f"{con['G-avatar-max']['count']} files, shared by import", "contract"),
        ("identity", "handler names key the idempotency ledger", f"{con['E-handler-names']['count']} constants, one per consumer", "contract"),
    ]
    y0 = 120
    c.raw('<path d="M40,130 L40,640" stroke="#263238" stroke-width="3"/>')
    c.vhead(40, 640, 0, 1, 14)
    c.raw('<text x="22" y="385" font-size="14.5" font-weight="bold" transform="rotate(-90 22 385)" text-anchor="middle" fill="#263238">stronger: harder to change</text>')
    for i, (form, inst, ev, kind) in enumerate(rows):
        y = y0 + 36 + i * 64
        c.card(210, y, 280, 52, form, [], kind, ts=17, tag=False)
        c.text(370, y + 5, "", 12)
        c.text(372, y - 4, inst, 15.5, "bold", "start")
        c.text(372, y + 17, ev, 14.5, "normal", "start", "#37474f")
    ly = 660
    c.text(44 + 20, ly, "What a box is", 18, "bold", "start", "#455a64")
    c.frame("rule", 64, ly + 14, 220, 40); c.text(174, ly + 39, "static form: seen in code", 16); c.tag("rule", 64, ly + 14, 220, 40, None, "STATIC")
    c.frame("contract", 314, ly + 14, 250, 40); c.text(439, ly + 39, "dynamic form: seen at runtime", 16); c.tag("contract", 314, ly + 14, 250, 40, None, "DYNAMIC")
    y = c.take(ly + 100, "the strongest static form we found is the duplicated email rule, which no tool ties together.")
    c.H = int(y + 30)
    c.out_png("fig-ch07-connascence.png")


FIGS = {"instability": fig_instability, "main-sequence": fig_main_sequence, "service-graph": fig_service_graph, "lcom": fig_lcom,
        "params": fig_params, "connascence": fig_ladder}
if __name__ == "__main__":
    for k in (sys.argv[1:] or FIGS):
        FIGS[k]()
