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
            self.text(44, y - 8, "Take-away: " + takeaway, 16.5, "bold", "start", "#37474f")
            return y - 8
        self.text(44, y, "What an arrow means", 18, "bold", "start", "#455a64")
        for i, (ak, lab) in enumerate(arrows):
            ax = 44 + (i % 3) * 315
            ay = y + 32 + (i // 3) * 34
            self.edge(ak, [(ax + 4, ay), (ax + 86, ay)])
            self.label(ak, ax + 100, ay + 6, lab, anchor="start", plate=False, prefix=False)
        y += 32 + ((len(arrows) - 1) // 3) * 34 + 52
        self.text(44, y, "Take-away: " + takeaway, 16.5, "bold", "start", "#37474f")
        return y

    def finish(self, ly, kinds, arrows, takeaway):
        """Legend plus take-away line; sets the canvas height so nothing is cut."""
        y = self.legend2(ly, kinds, arrows, takeaway)
        self.H = int(y + 30)
        return y


def titled(W, H, n, name, sub):
    f = Fig(W, H)
    f.title(f"{n} · {name}", sub)
    return f
