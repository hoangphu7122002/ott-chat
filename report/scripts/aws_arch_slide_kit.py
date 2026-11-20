"""Toolkit for the slide diagrams in the same AWS-architecture style as aws-arch.png and aws-ha-slide.png.

Reuses aws_arch_figs.py (Fig, icons, palette, fonts, save). Canvas is 1720 px wide (= the slide content width), so text
drawn at 16 px is 16 px on the slide. Output goes to report/presentation/images/aws-<name>.png and .svg.

Arrow kinds: req (solid), async (purple dashed), fail (red), dns (grey dotted).
"""
import math
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from aws_arch_figs import (Fig, INK, GREY, TEAL, ORANGE, GREEN, AZBLUE, ASSUME, FONT, tw, uri, OUT)  # noqa: F401

PURPLE, RED, SLATE = "#6a1b9a", "#c62828", "#78909c"
KINDS = {
    "req": (INK, "", "request"),
    "async": (PURPLE, "9,5", "async event or queue"),
    "fail": (RED, "", "failure or removal"),
    "dns": (SLATE, "3,4", "lookup"),
}
W = 1720


class SF(Fig):
    def __init__(self, h=760):
        super().__init__()
        self.w, self.h = W, h
        self.nodes = {}
        self.kind_names = {}

    # ---- nodes
    def n(self, id, x, y, icon, title, subs=(), size=60, ts=19, ss=16.5, badge=None, dlq=False, opacity=1):
        self.node(x, y, icon, title, list(subs), size=size, ts=ts, ss=ss, opacity=opacity)
        if dlq:
            self.out.append(f'<rect x="{x - size / 2 - 4}" y="{y - size / 2 + 2}" width="40" height="18" rx="3" fill="{RED}"/>')
            self.text(x - size / 2 + 16, y - size / 2 + 15, "DLQ", 12.5, "bold", "middle", "#fff")
        bottom = y + size / 2 + 18 + 18.5 * len(subs) + 5
        self.nodes[id] = dict(x=x, y=y, h=size / 2 + 5, w=size / 2 + 5, bottom=bottom, top=y - size / 2 - 5)
        if badge:
            self.step(x + size / 2 + 6, y - size / 2 - 2, badge)

    def box(self, id, x, y, w, h, title, subs=(), color=TEAL, dash="", fill="#fff", ts=18, ss=16.5, badge=None):
        self.rect(x - w / 2, y - h / 2, x + w / 2, y + h / 2, stroke=color, dash=dash, fill=fill, sw=2, rx=8)
        n = 1 + len(subs)
        y0 = y - (n - 1) * 11 + 5
        self.text(x, y0, title, ts, "bold", "middle", INK)
        for i, s in enumerate(subs):
            self.text(x, y0 + 22 * (i + 1), s, ss, "normal", "middle", "#455a64")
        self.nodes[id] = dict(x=x, y=y, h=h / 2, w=w / 2, bottom=y + h / 2, top=y - h / 2)
        if badge:
            self.step(x + w / 2 - 4, y - h / 2 + 2, badge)

    def tag(self, id, text, color=GREEN, size=15.5, dy=12, fill="#fff"):
        nd = self.nodes[id]
        w = tw(text, size, True) + 18
        y = nd["bottom"] + dy
        self.out.append(f'<rect x="{nd["x"] - w / 2}" y="{y}" width="{w}" height="{size + 10}" rx="{(size + 10) / 2}" fill="{fill}" stroke="{color}" stroke-width="1.8"/>')
        self.text(nd["x"], y + size + 1, text, size, "bold", "middle", color)

    def edge(self, id, d):
        nd = self.nodes[id]
        return {"r": (nd["x"] + nd["w"], nd["y"]), "l": (nd["x"] - nd["w"], nd["y"]),
                "u": (nd["x"], nd["top"]), "d": (nd["x"], nd["bottom"])}[d]

    # ---- arrows
    def a(self, src, dst, kind="req", label=None, via=None, badge=None, both=False, lpos=None, ls=17, bpos=None):
        s, d = self.nodes[src], self.nodes[dst]
        col, dash, _ = KINDS[kind]
        if via:
            f = via[0]
            sd = ("r" if f[0] > s["x"] else "l") if abs(f[1] - s["y"]) < 2 else ("d" if f[1] > s["y"] else "u")
            l = via[-1]
            ed = ("l" if l[0] < d["x"] else "r") if abs(l[1] - d["y"]) < 2 else ("u" if l[1] < d["y"] else "d")
            pts = [self.edge(src, sd)] + list(via) + [self.edge(dst, ed)]
        else:
            dx, dy = d["x"] - s["x"], d["y"] - s["y"]
            if abs(dx) >= abs(dy):
                sd, ed = ("r", "l") if dx > 0 else ("l", "r")
                p, q = self.edge(src, sd), self.edge(dst, ed)
                pts = [p, q] if abs(p[1] - q[1]) < 2 else [p, ((p[0] + q[0]) / 2, p[1]), ((p[0] + q[0]) / 2, q[1]), q]
            else:
                sd, ed = ("d", "u") if dy > 0 else ("u", "d")
                p, q = self.edge(src, sd), self.edge(dst, ed)
                pts = [p, q] if abs(p[0] - q[0]) < 2 else [p, (p[0], (p[1] + q[1]) / 2), (q[0], (p[1] + q[1]) / 2), q]
        self.arrow(pts, color=col, dash=dash, both=both)
        # label on the longest segment
        best = max(range(len(pts) - 1), key=lambda i: abs(pts[i + 1][0] - pts[i][0]) + abs(pts[i + 1][1] - pts[i][1]))
        (x0, y0), (x1, y1) = pts[best], pts[best + 1]
        mx, my = (x0 + x1) / 2, (y0 + y1) / 2
        horiz = abs(x1 - x0) >= abs(y1 - y0)
        if label:
            if lpos:
                self.text(lpos[0], lpos[1], label, ls, "normal", lpos[2] if len(lpos) > 2 else "middle", "#37474f", True, halo=True)
            elif horiz:
                self.text(mx, my - 9, label, ls, "normal", "middle", "#37474f", True, halo=True)
            else:
                self.text(mx + 10, my + 5, label, ls, "normal", "start", "#37474f", True, halo=True)
        if badge:
            if bpos:
                self.step(*bpos, badge)
            elif horiz:
                self.step(mx, my - 34 if label else my - 20, badge)
            else:
                self.step(mx - 24, my, badge)
        return pts

    # ---- frames
    def shell(self, bot, left=None, right=None, region="Region ap-southeast-1 (Singapore)", top=10, gap=24, region_frame=True):
        """left/right = (label, width). Returns (x0, x1) of the AWS Cloud frame."""
        x0, x1 = 10, W - 10
        if left:
            self.group(10, top, 10 + left[1], bot, left[0], stroke=GREY, dash="6,4")
            x0 = 10 + left[1] + gap
        if right:
            self.group(W - 10 - right[1], top, W - 10, bot, right[0], stroke="#78909c", dash="6,4")
            x1 = W - 10 - right[1] - gap
        self.group(x0, top, x1, bot, "AWS Cloud", stroke=INK, icon="aws")
        if region_frame:
            self.group(x0 + 10, top + 38, x1 - 10, bot - 10, region, stroke=TEAL, dash="7,5", size=16)
        return x0, x1

    def lane(self, x, y, label, color=GREY):
        self.text(x, y, label, 17, "bold", "start", color)

    def sep(self, y, x0, x1):
        self.out.append(f'<line x1="{x0}" y1="{y}" x2="{x1}" y2="{y}" stroke="#cfd8dc" stroke-dasharray="3,5"/>')

    # ---- legend
    def legend(self, steps=(), kinds=("req", "async", "fail"), cols=2, note=None, colw=None):
        """Draw the numbered legend and arrow-kind key at the bottom; return the y where the diagram frames must stop."""
        rows = math.ceil(len(steps) / cols) if steps else 0
        krows = len(kinds) if steps else 1
        nrows = max(rows, krows) if steps else 1
        rh = 29
        top = self.h - 14 - nrows * rh - (18 if note else 0) - 10
        self.out.append(f'<line x1="14" y1="{top}" x2="{W - 14}" y2="{top}" stroke="#cfd8dc"/>')
        kx = W - 330
        if steps:
            cw = colw or (kx - 40) / cols
            for i, s in enumerate(steps):
                col, row = divmod(i, rows)
                x, y = 20 + col * cw, top + 28 + row * rh
                self.out.append(f'<circle cx="{x + 11}" cy="{y - 5}" r="11" fill="{ORANGE}"/>')
                self.text(x + 11, y, str(i + 1), 14, "bold", "middle", "#fff")
                self.text(x + 30, y, s, 17.5, "normal", "start", INK)
            for i, k in enumerate(kinds):
                col, dash, lab = KINDS[k]
                lab = self.kind_names.get(k, lab)
                y = top + 28 + i * rh
                self.arrow([(kx, y - 5), (kx + 50, y - 5)], color=col, dash=dash)
                self.text(kx + 60, y, lab, 17.5, "normal", "start", INK)
        else:
            x = 20
            for i, k in enumerate(kinds):
                col, dash, lab = KINDS[k]
                lab = self.kind_names.get(k, lab)
                xx = 40 + i * 330
                self.arrow([(xx, top + 24), (xx + 50, top + 24)], color=col, dash=dash)
                self.text(xx + 60, top + 29, lab, 16, "normal", "start", INK)
        if note:
            self.text(20, self.h - 12, note, 14.5, "normal", "start", GREY, italic=True)
        return top - 10

    def done(self, name):
        png = self.save(f"aws-{name}")
        print("wrote", png)
        return png
