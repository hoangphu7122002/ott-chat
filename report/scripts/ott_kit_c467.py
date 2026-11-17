"""Figure helper for chapters 4, 6 and 7: the shared ott-chat kit (_kit11_13.py, built on servant_kit/kit.py) plus the
extra box kinds these chapters need. Every pair of kinds differs in at least two non-colour channels (outline shape,
border style, fill pattern, text tag); arrows differ in line style and head. Canvas is about 1000 px wide and is
printed at \\linewidth, so box titles of 17 px print at about 8 pt.

Chrome (macOS path in servant_kit/kit.py) renders the PNG. A grayscale copy goes to $OTT_GRAY_DIR (default: a temp
directory) so that the grayscale check of README.md can be done by eye.
"""
from __future__ import annotations

import os
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
sys.path.insert(0, str(Path(__file__).resolve().parent / "servant_kit"))
import kit  # noqa: E402
import _kit11_13 as base  # noqa: E402
from _kit11_13 import FIG, KIND, MIN  # noqa: E402,F401
from kit import ARROW, STYLE, INK, text_w  # noqa: E402,F401

# ---- extra box kinds ------------------------------------------------------------------------------------------------
STYLE.update({
    "queue":    dict(fill="#f3e5f5", stroke="#6a1b9a", shape="hex",     dash="6,4", width=2.4, pattern="p-queue",  tag="QUEUE"),
    "domain":   dict(fill="#e3f2fd", stroke="#0d47a1", shape="square",  dash="",    width=3.2, pattern="p-domain", tag="DOMAIN"),
    "usecase":  dict(fill="#e8eaf6", stroke="#283593", shape="cut",     dash="",    width=2.6, pattern=None,       tag="USE CASE"),
    "port":     dict(fill="#ffffff", stroke="#1565c0", shape="pill",    dash="2,5", width=2.8, pattern=None,       tag="PORT"),
    "contract": dict(fill="#fffde7", stroke="#827717", shape="square",  dash="10,4", width=2.2, pattern=None,      tag="CONTRACT"),
})
KIND.update({
    "queue": ("queue", "QUEUE"), "domain": ("domain", "DOMAIN"), "usecase": ("usecase", "USE CASE"),
    "port": ("port", "PORT"), "contract": ("contract", "CONTRACT"), "adapter": ("custom", "ADAPTER"),
    "entry": ("rule", "ENTRYPOINT"),
})
# arrow kinds: path = synchronous call, event = asynchronous event, supply = static dependency / read, runtime = two-way
ARROW["event"] = dict(col="#6a1b9a", w=2.6, dash="12,6", head="hollow", both=False, prefix="", bold=False, italic=True)


class Fig(base.Fig):
    tag_size = 14

    @staticmethod
    def defs():
        d = base.Fig.defs()
        extra = ('<pattern id="p-queue" width="9" height="9" patternUnits="userSpaceOnUse">'
                 '<line x1="4.5" y1="0" x2="4.5" y2="9" stroke="#6d6d6d" stroke-width="1.2" opacity="0.45"/></pattern>'
                 '<pattern id="p-domain" width="8" height="8" patternUnits="userSpaceOnUse">'
                 '<line x1="0" y1="2" x2="8" y2="2" stroke="#6d6d6d" stroke-width="1.6" opacity="0.4"/></pattern>')
        return d.replace("</defs>", extra + "</defs>")

    @staticmethod
    def _outline(shape, x, y, w, h):
        if shape == "hex":
            c = 16
            pts = [(x + c, y), (x + w - c, y), (x + w, y + h / 2), (x + w - c, y + h), (x + c, y + h), (x, y + h / 2)]
            return ['<polygon points="' + " ".join(f"{a},{b}" for a, b in pts) + '" {p}/>']
        if shape == "cut":
            c = 16
            pts = [(x, y), (x + w - c, y), (x + w, y + c), (x + w, y + h), (x, y + h)]
            return ['<polygon points="' + " ".join(f"{a},{b}" for a, b in pts) + '" {p}/>']
        return kit.Canvas._outline(shape, x, y, w, h)

    def take(self, y, text):
        """Take-away line, wrapped to the canvas width; returns the y of the last line."""
        full = "Take-away: " + text
        maxw = self.W - 88
        if text_w(full, 16.5, True) <= maxw:
            self.text(44, y, full, 16.5, "bold", "start", "#37474f")
            return y
        words, line, lines = full.split(" "), "", []
        for w in words:
            if text_w(line + " " + w, 16.5, True) > maxw and line:
                lines.append(line)
                line = w
            else:
                line = (line + " " + w).strip()
        lines.append(line)
        for i, ln in enumerate(lines):
            self.text(44, y + 24 * i, ln, 16.5, "bold", "start", "#37474f")
        return y + 24 * (len(lines) - 1)

    def legend2(self, ly, kinds, arrows, takeaway):
        """Same as the shared legend, but the label of a store gets a halo so the pattern lines do not cross it."""
        self.text(44, ly, "What a box is", 18, "bold", "start", "#455a64")
        x, y = 44, ly + 14
        for k, lab, tg in kinds:
            kk, dtag = KIND[k]
            w = max(text_w(lab, 16) + 30, text_w(tg or dtag, 12, True) + 44)
            if x + w > self.W - 30:
                x, y = 44, y + 58
            if k == "store":
                for el in self._outline("cyl", x, y, w, 44):
                    self.out.append(el.format(p='fill="#fff8e1" stroke="none"'))
                    self.out.append(el.format(p='fill="url(#p-store)" stroke="none"'))
                    self.out.append(el.format(p='fill="none" stroke="#6d4c41" stroke-width="2.4"'))
                self.text(x + w / 2, y + 29, lab, 16, halo="#fff8e1")
            else:
                self.frame(kk, x, y, w, 40)
                self.text(x + w / 2, y + 25, lab, 16, halo=STYLE[kk]["fill"] if STYLE[kk]["pattern"] else None)
            old = self.tag_size
            self.tag_size = 12
            self.tag(kk, x, y, w, 44 if k == "store" else 40, "cyl" if k == "store" else None, tg or dtag)
            self.tag_size = old
            x += w + 22
        y += 78
        if not arrows:
            return self.take(y - 8, takeaway)
        self.text(44, y, "What an arrow means", 18, "bold", "start", "#455a64")
        for i, (ak, lab) in enumerate(arrows):
            ax = 44 + (i % 3) * 315
            ay = y + 32 + (i // 3) * 34
            self.edge(ak, [(ax + 4, ay), (ax + 86, ay)])
            self.label(ak, ax + 100, ay + 6, lab, anchor="start", plate=False, prefix=False)
        y += 32 + ((len(arrows) - 1) // 3) * 34 + 52
        return self.take(y, takeaway)

    def finish(self, ly, kinds, arrows, takeaway):
        """Legend plus take-away line; sets the canvas height so nothing is cut."""
        y = self.legend2(ly, kinds, arrows, takeaway)
        self.H = int(y + 30)
        return y


def titled(W, H, n, name, sub):
    f = Fig(W, H)
    f.title(f"{n} · {name}", sub)
    return f


# ---- notation helpers: UML class, ER, C4 (house look: ink outlines, legend, take-away) --------------------------------
import math  # noqa: E402


def _unit(x1, y1, x2, y2):
    d = math.hypot(x2 - x1, y2 - y1) or 1.0
    return (x2 - x1) / d, (y2 - y1) / d


class Notation(Fig):
    def raw(self, s):
        self.out.append(s)

    def poly(self, pts, dash="", w=2.0, col="#263238"):
        d = "M" + " L".join(f"{x},{y}" for x, y in pts)
        self.raw(f'<path d="{d}" fill="none" stroke="{col}" stroke-width="{w}"' + (f' stroke-dasharray="{dash}"' if dash else "") + "/>")

    # --- line-end glyphs; (x, y) is the point on the box edge, (ux, uy) points INTO the box
    def diamond(self, x, y, ux, uy, filled=True, s=9):
        px, py = -uy, ux
        pts = [(x, y), (x - ux * s - px * s * 0.6, y - uy * s - py * s * 0.6), (x - ux * 2 * s, y - uy * 2 * s),
               (x - ux * s + px * s * 0.6, y - uy * s + py * s * 0.6)]
        self.raw('<polygon points="' + " ".join(f"{a},{b}" for a, b in pts) + f'" fill="{"#263238" if filled else "#ffffff"}" stroke="#263238" stroke-width="2"/>')

    def vhead(self, x, y, ux, uy, s=11):
        px, py = -uy, ux
        self.raw(f'<path d="M{x - ux * s - px * s * 0.5},{y - uy * s - py * s * 0.5} L{x},{y} L{x - ux * s + px * s * 0.5},{y - uy * s + py * s * 0.5}" '
                 'fill="none" stroke="#263238" stroke-width="2"/>')

    def crow(self, x, y, ux, uy, s=13):
        px, py = -uy, ux
        bx, by = x - ux * s, y - uy * s
        for k in (-1, 0, 1):
            self.raw(f'<path d="M{bx},{by} L{x + k * px * s * 0.55},{y + k * py * s * 0.55}" stroke="#263238" stroke-width="2" fill="none"/>')

    def bar(self, x, y, ux, uy, s=7, off=12):
        px, py = -uy, ux
        cx, cy = x - ux * off, y - uy * off
        self.raw(f'<path d="M{cx - px * s},{cy - py * s} L{cx + px * s},{cy + py * s}" stroke="#263238" stroke-width="2.2"/>')

    def ring(self, x, y, ux, uy, r=5, off=22):
        self.raw(f'<circle cx="{x - ux * off}" cy="{y - uy * off}" r="{r}" fill="#ffffff" stroke="#263238" stroke-width="2"/>')

    def plate(self, x, y, s, size=14.5, anchor="middle", style="normal", weight="normal"):
        tw = text_w(s, size, weight == "bold") + 10
        x0 = {"middle": x - tw / 2, "start": x - 4, "end": x - tw + 4}[anchor]
        self.raw(f'<rect x="{x0}" y="{y - size}" width="{tw}" height="{size + 7}" fill="#ffffff" opacity="0.95"/>')
        self.text(x, y, s, size, weight, anchor, INK, style)

    # --- UML class: returns (x, y, w, h)
    def uml_class(self, cx, y, w, stereo, name, attrs, ops=(), fill="#ffffff", dashed=False):
        row = 21
        h_head = 50
        h_attr = 10 + row * max(len(attrs), 1) if attrs else 8
        h_ops = (10 + row * len(ops)) if ops else 0
        h = h_head + h_attr + h_ops
        x = cx - w / 2
        dash = ' stroke-dasharray="9,5"' if dashed else ""
        self.raw(f'<rect x="{x}" y="{y}" width="{w}" height="{h}" fill="#ffffff" stroke="#263238" stroke-width="2.4"{dash}/>')
        self.raw(f'<rect x="{x}" y="{y}" width="{w}" height="{h_head}" fill="{fill}" stroke="#263238" stroke-width="2.4"{dash}/>')
        self.text(cx, y + 19, f"«{stereo}»", 14, "normal", "middle", "#455a64", "italic")
        self.text(cx, y + 40, name, 17.5, "bold")
        yy = y + h_head + 20
        for a in attrs:
            self.text(x + 10, yy, a, 14.5, "normal", "start")
            yy += row
        if ops:
            ly = y + h_head + h_attr
            self.raw(f'<path d="M{x},{ly} L{x + w},{ly}" stroke="#263238" stroke-width="2"/>')
            yy = ly + 20
            for o in ops:
                self.text(x + 10, yy, o, 14.5, "normal", "start")
                yy += row
        return x, y, w, h

    # --- ER entity (top-left based)
    def entity(self, x, y, w, name, attrs, note=None):
        """attrs: list of (key, column); key in {'PK','UK',''}. Returns (x, y, w, h)."""
        row = 21
        h = 36 + 26 + row * len(attrs)
        self.raw(f'<rect x="{x}" y="{y}" width="{w}" height="{h}" fill="#ffffff" stroke="#6d4c41" stroke-width="2.4"/>')
        self.raw(f'<rect x="{x}" y="{y}" width="{w}" height="36" fill="#fff8e1" stroke="#6d4c41" stroke-width="2.4"/>')
        self.raw(f'<rect x="{x}" y="{y}" width="{w}" height="36" fill="url(#p-store)" stroke="none"/>')
        self.text(x + w / 2, y + 25, name, 17, "bold", halo="#fff8e1")
        yy = y + 36 + 22
        for key, col in attrs:
            self.text(x + 10, yy, key, 13, "bold", "start", "#6d4c41")
            self.text(x + 44, yy, col, 14.5, "normal", "start")
            yy += row
        self.tag("store", x, y, w, h, "square", "STORE")
        return x, y, w, h

    def legend_er(self, ly, takeaway, extra_boxes=()):
        self.text(44, ly, "What a box is", 18, "bold", "start", "#455a64")
        x, y = 44, ly + 14
        # sample entity
        self.raw(f'<rect x="{x}" y="{y}" width="330" height="58" fill="#ffffff" stroke="#6d4c41" stroke-width="2.4"/>')
        self.raw(f'<rect x="{x}" y="{y}" width="330" height="24" fill="#fff8e1" stroke="#6d4c41" stroke-width="2.4"/>')
        self.text(x + 165, y + 18, "table name", 14.5, "bold")
        self.text(x + 10, y + 42, "PK", 12, "bold", "start", "#6d4c41")
        self.text(x + 40, y + 42, "column (PK primary key, UK unique)", 13.5, "normal", "start")
        self.tag("store", x, y, 330, 58, "square", "STORE")
        x += 360
        for k, lab, tg in extra_boxes:
            kk, dtag = KIND[k]
            w = max(text_w(lab, 16) + 30, text_w(tg, 12, True) + 44)
            self.frame(kk, x, y, w, 40)
            self.text(x + w / 2, y + 25, lab, 16, halo=STYLE[kk]["fill"] if STYLE[kk]["pattern"] else None)
            old, self.tag_size = self.tag_size, 12
            self.tag(kk, x, y, w, 40, None, tg)
            self.tag_size = old
            x += w + 22
        y += 92
        self.text(44, y, "What a line means", 18, "bold", "start", "#455a64")
        ay = y + 38
        self.poly([(48, ay), (150, ay)], "9,6")
        self.bar(150, ay, 1, 0)
        self.crow(150, ay, 1, 0)
        self.text(168, ay + 5, "one-to-many logical reference (dashed: no foreign key in the database)", 15, anchor="start", style="italic", color="#37474f")
        y = self.take(ay + 52, takeaway)
        self.H = int(y + 30)
        return y


def titled_n(W, H, n, name, sub):
    f = Notation(W, H)
    f.title(f"{n} · {name}", sub)
    return f
