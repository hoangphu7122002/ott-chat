"""ott-chat figure helper on top of servant_kit/kit.py (the servant-thesis kit), used by ch11, ch12 and ch13 generators.

Box kinds differ in outline shape + border style + fill pattern + a text tag (readable in grayscale).
Arrow kinds differ in line style + head shape.  Text sizes are set for a canvas about 1000 px wide placed at
\\linewidth (16 cm), so 17 px prints at about 8 pt.
Run the generators with any Python 3 (the kit needs only the standard library and Google Chrome for the PNG).
"""
from __future__ import annotations

import os
import subprocess
import sys
import tempfile
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent / "servant_kit"))
import kit  # noqa: E402
from kit import ARROW, STYLE, Canvas, INK, text_w  # noqa: E402

FIG = Path(__file__).resolve().parent.parent / "figures"
GRAY_DIR = Path(os.environ.get("OTT_GRAY_DIR", tempfile.gettempdir())) / "ott-fig-gray"

# ott-chat kinds: (kit kind used for the outline, default tag text)
#   service  square, solid, thick, no pattern        (code we wrote)
#   managed  round, dashed, dots                     (AWS or SaaS service we configure)
#   external square, dash-dot, crosses               (outside our control)
#   store    cylinder, solid, horizontal lines       (data at rest)
#   client   pill, thin                              (browser, app, person)
#   gap      chamfer, hatched                        (a gap or plan, not built)
KIND = {
    "service": ("rule", "SERVICE"),
    "managed": ("custom", "MANAGED"),
    "external": ("reuse", "EXTERNAL"),
    "client": ("human", "CLIENT"),
    "gap": ("ai", "GAP"),
    "store": ("rule", "STORE"),
}

MIN = 17


class Fig(Canvas):
    tag_size = 14

    def __init__(self, W=1000, H=600):
        super().__init__(W, H)

    @staticmethod
    def defs():
        d = Canvas.defs()
        extra = ('<pattern id="p-store" width="10" height="7" patternUnits="userSpaceOnUse">'
                 '<line x1="0" y1="3.5" x2="10" y2="3.5" stroke="#6d6d6d" stroke-width="1" opacity="0.4"/></pattern>')
        return d.replace("</defs>", extra + "</defs>")

    def _outline_of(self, k):
        return "cyl" if k == "store" else None

    def card(self, cx, cy, w, h, title, lines=(), k="service", tag=True, tag_text=None, ts=19, ls=MIN - 1, dashed=None):
        kk, default_tag = KIND[k]
        x, y = cx - w / 2, cy - h / 2
        shape = self._outline_of(k)
        st = STYLE[kk]
        if k == "store":
            # cylinder: solid border, horizontal-line pattern, warm fill
            for el in self._outline("cyl", x, y, w, h):
                self.out.append(el.format(p='fill="#fff8e1" stroke="none"'))
                self.out.append(el.format(p='fill="url(#p-store)" stroke="none"'))
                self.out.append(el.format(p='fill="none" stroke="#6d4c41" stroke-width="2.4"'))
        else:
            self.frame(kk, x, y, w, h)
        gap = ls * 1.28
        n = len(lines)
        total = ts + gap * n
        yy = cy - total / 2 + ts * 0.82 + (12 if k == "store" else 0) - (7 if tag else 0)
        halo = st["fill"] if (st["pattern"] and k != "store") else ("#fff8e1" if k == "store" else None)
        self.text(cx, yy, title, ts, "bold", halo=halo)
        yy += gap * 0.2 + ts * 0.3
        for line in lines:
            yy += gap
            self.text(cx, yy - 2, line, ls, color="#263238", halo=halo)
        if tag:
            self.tag(kk, x, y, w, h, "cyl" if k == "store" else None, tag_text or default_tag)

    def diamond(self, cx, cy, w, h, text, ts=16):
        """Decision (user-flow and flowchart notation): thin-bordered diamond, white fill, tag DECISION."""
        pts = f"{cx},{cy - h/2} {cx + w/2},{cy} {cx},{cy + h/2} {cx - w/2},{cy}"
        self.out.append(f'<polygon points="{pts}" fill="#ffffff" stroke="#263238" stroke-width="2.2"/>')
        lines = text.split("\n")
        for i, ln in enumerate(lines):
            self.text(cx, cy + 5 + (i - (len(lines) - 1) / 2) * 19, ln, ts)

    def rect(self, x, y, w, h, fill="#ffffff", stroke="#263238", sw=2.0, dash=None, rx=0):
        d = f' stroke-dasharray="{dash}"' if dash else ""
        self.out.append(f'<rect x="{x}" y="{y}" width="{w}" height="{h}" rx="{rx}" fill="{fill}" stroke="{stroke}" stroke-width="{sw}"{d}/>')

    def arrow(self, kind, pts, label=None, lx=None, ly=None):
        self.edge(kind, pts)
        if label:
            self.label(kind, lx, ly, label, prefix=False)

    def label(self, kind, x, y, s, anchor="middle", plate=True, prefix=True):
        a = ARROW[kind]
        s = (a["prefix"] if prefix else "") + s
        if plate:
            tw = text_w(s, 16, a["bold"]) + 14
            x0 = {"middle": x - tw / 2, "start": x - 7, "end": x - tw + 7}[anchor]
            self.out.append(f'<rect x="{x0}" y="{y - 16}" width="{tw}" height="23" rx="4" fill="#ffffff" opacity="0.94"/>')
        self.text(x, y, s, 16, "bold" if a["bold"] else "normal", anchor, INK, "italic" if a["italic"] else "normal")

    def note(self, x, y, s, size=16, anchor="middle", color="#37474f"):
        self.text(x, y, s, size, "normal", anchor, color, "italic")

    def legend2(self, ly, kinds, arrows, takeaway):
        """kinds: [(k, label, tag_text)] ; arrows: [(arrow_kind, label)]. Returns nothing; draws to the bottom."""
        self.text(44, ly, "What a box is", 18, "bold", "start", "#455a64")
        x, y = 44, ly + 14
        for k, lab, tg in kinds:
            kk, dtag = KIND[k]
            w = max(text_w(lab, 16) + 30, text_w(tg or dtag, 12, True) + 44)
            if x + w > self.W - 30:
                x, y = 44, y + 58
            if k == "store":
                for el in self._outline("cyl", x, y, w, 40):
                    self.out.append(el.format(p='fill="#fff8e1" stroke="none"'))
                    self.out.append(el.format(p='fill="url(#p-store)" stroke="none"'))
                    self.out.append(el.format(p='fill="none" stroke="#6d4c41" stroke-width="2.4"'))
            else:
                self.frame(kk, x, y, w, 40)
            halo = STYLE[kk]["fill"] if (STYLE[kk]["pattern"] and k != "store") else None
            self.text(x + w / 2, y + (27 if k == "store" else 25), lab, 16, halo=halo)
            old = self.tag_size
            self.tag_size = 12
            self.tag(kk, x, y, w, 40, "cyl" if k == "store" else None, tg or dtag)
            self.tag_size = old
            x += w + 22
        y += 78
        if arrows:
            self.text(44, y, "What an arrow means", 18, "bold", "start", "#455a64")
            ax, ay = 44, y + 32
            for ak, lab in arrows:
                a_ = ARROW[ak]
                w = 96 + text_w(lab, 16, a_["bold"]) + 36
                if ax + w > self.W - 30:
                    ax, ay = 44, ay + 36
                self.edge(ak, [(ax + 4, ay), (ax + 86, ay)])
                self.label(ak, ax + 100, ay + 6, lab, anchor="start", plate=False, prefix=False)
                ax += w
            y = ay + 56
        else:
            y += 6
        words = ("Take-away: " + takeaway).split()
        lines, cur = [], ""
        for w_ in words:
            if text_w(cur + " " + w_, 16.5, True) > self.W - 100 and cur:
                lines.append(cur)
                cur = w_
            else:
                cur = (cur + " " + w_).strip()
        lines.append(cur)
        for i, ln in enumerate(lines):
            self.text(44, y + 22 * i, ln, 16.5, "bold", "start", "#37474f")
        y += 22 * (len(lines) - 1)
        return y

    def out_png(self, name):
        """Write figures/<name>.png (2x) and a grayscale copy in GRAY_DIR. Own Chrome profile and timeout, so several
        agents rendering at once do not block each other."""
        GRAY_DIR.mkdir(parents=True, exist_ok=True)
        png = FIG / name
        svg = self.svg()
        (GRAY_DIR / (name[:-4] + ".svg")).write_text(svg)
        with tempfile.TemporaryDirectory() as tmp:
            for out, css in ((png, ""), (GRAY_DIR / name, "filter:grayscale(1)")):
                html = os.path.join(tmp, "p.html")
                Path(html).write_text(f'<html><head><meta charset="utf-8"></head><body style="margin:0;{css}">{svg}</body></html>', encoding="utf-8")
                prof = os.path.join(tmp, "profile")
                t0 = time.time()
                try:
                    subprocess.run([kit.CHROME, "--headless=new", "--disable-gpu", "--hide-scrollbars", "--force-device-scale-factor=2",
                                    f"--user-data-dir={prof}", f"--window-size={self.W},{self.H}", f"--screenshot={out}", f"file://{html}"],
                                   stderr=subprocess.DEVNULL, check=True, timeout=90)
                except (subprocess.CalledProcessError, subprocess.TimeoutExpired):
                    if not (out.exists() and out.stat().st_mtime >= t0 - 1):
                        raise
        print("wrote", name)
