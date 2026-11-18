"""ott-chat figures: the servant-thesis drawing kit (scripts/servant_kit/kit.py) plus ott-chat box kinds.

Every kind differs from every other by at least two non-colour channels (outline shape, border style, fill pattern,
text tag). Arrow kinds are the kit's own (line style + head shape); each figure says in its legend what they mean.

  SERVICE   chamfered corners, thick solid border, no fill pattern     code we wrote and deploy
  STORE     cylinder outline, thin solid border, horizontal lines      database, bucket, table
  QUEUE     rounded corners, solid border, vertical stripes            topic, queue, dead-letter queue
  CLIENT    rounded corners, dashed border, no pattern                 browser, app
  EXTERNAL  square corners, dash-dot border, cross hatch (kit "reuse") a vendor or a managed service we do not run
  RULE      square corners, thick solid border, no pattern (kit)       a deterministic check or script
  HUMAN     pill, thin border (kit)                                    a person

Render with a Python that has nothing special (stdlib only); Chrome is used for the PNG (2x).
"""
from __future__ import annotations

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent / "servant_kit"))
import kit  # noqa: E402

# A figure is printed at the text width (about 15.5 cm), so its canvas is about 1250 px wide and every text size of the
# kit is multiplied by F: the 14.5 px line text prints at about 6 pt and the 18 px box titles at about 8 pt.
F = 1.2
_text_w = kit.text_w
kit.text_w = lambda s, size, bold=False: _text_w(s, size * F, bold)

FIG = Path(__file__).resolve().parent.parent / "figures"
SCRATCH = Path("/tmp/ott-fig-gray")

kit.STYLE["service"] = dict(fill="#e3f2fd", stroke="#1565c0", shape="chamfer", dash="", width=3.0, pattern=None, tag="SERVICE")
kit.STYLE["store"] = dict(fill="#fff8e1", stroke="#8d6e00", shape="cyl", dash="", width=1.8, pattern="p-store", tag="STORE")
kit.STYLE["queue"] = dict(fill="#f3e5f5", stroke="#6a1b9a", shape="round", dash="", width=2.4, pattern="p-queue", tag="QUEUE")
kit.STYLE["client"] = dict(fill="#ffffff", stroke="#37474f", shape="round", dash="9,5", width=2.2, pattern=None, tag="CLIENT")
kit.STYLE["reuse"] = dict(kit.STYLE["reuse"], tag="EXTERNAL")
kit.ARROW["learn"] = dict(kit.ARROW["learn"], prefix="")   # no "loop:" prefix: each figure says what its arrows mean
kit.ARROW["runtime"] = dict(kit.ARROW["runtime"], prefix="")


kit.STYLE["planned"] = dict(fill="#ffffff", stroke="#455a64", shape="square", dash="2,6", width=2.6, pattern=None, tag="PLANNED")
kit.STYLE["pass"] = dict(fill="#ffffff", stroke="#2e7d32", shape="round", dash="", width=3.0, pattern=None, tag="PASS")
kit.STYLE["fail"] = dict(fill="#ffebee", stroke="#c62828", shape="chamfer", dash="", width=3.0, pattern="p-ai", tag="FAIL")
kit.STYLE["blocked"] = dict(fill="#ffffff", stroke="#455a64", shape="square", dash="2,6", width=2.6, pattern=None, tag="BLOCKED")
kit.ARROW["reply"] = dict(col="#263238", w=2.2, dash="9,5", head="chevron", both=False, prefix="", bold=False, italic=False)

SERIES = [("#ffffff", None), ("#cfd8dc", None), ("#cfd8dc", "p-ai"), ("#ffffff", "p-custom"), ("#ffffff", "p-reuse")]


class OttCanvas(kit.Canvas):
    tag_size = 12.5

    def text(self, x, y, s, size=17, *a, **k):
        super().text(x, y, s, size * F, *a, **k)

    def rich(self, x, y, s, size=14.5, *a, **k):
        super().rich(x, y, s, size * F, *a, **k)

    def box(self, cx, cy, title, lines, kind, w=240, h=84, line_gap=25, **k):
        super().box(cx, cy, title, lines, kind, w=w, h=h, line_gap=line_gap, **k)

    @staticmethod
    def defs():
        d = kit.Canvas.defs()
        extra = ('<pattern id="p-store" width="10" height="7" patternUnits="userSpaceOnUse">'
                 '<line x1="0" y1="3.5" x2="10" y2="3.5" stroke="#6d6d6d" stroke-width="1.1" opacity="0.5"/></pattern>'
                 '<pattern id="p-queue" width="9" height="9" patternUnits="userSpaceOnUse">'
                 '<line x1="4.5" y1="0" x2="4.5" y2="9" stroke="#6d6d6d" stroke-width="1.3" opacity="0.5"/></pattern>')
        return d.replace("</defs>", extra + "</defs>")

    def num(self, x, y, n, r=17):
        """A numbered callout (white disc, black ring): ties a drawn place to a numbered paragraph or row."""
        self.out.append(f'<circle cx="{x}" cy="{y}" r="{r}" fill="#ffffff" stroke="#000000" stroke-width="2.4"/>')
        self.text(x, y + 6, str(n), 17, "bold", color="#000000")

    def takeaway(self, y, s):
        import textwrap
        lines = textwrap.wrap(s, 98)
        for i, l in enumerate(lines):
            self.text(44, y + i * 27, l, 16, "bold", "start", "#37474f")
        self.H = int(y + 27 * len(lines) + 24)

    def legend(self, ly, note, kinds, arrows=None, **_):
        """Wrapping legend: what a box is, what an arrow means, then the take-away. Sets the canvas height."""
        self.text(44, ly, "What a box is", 18, "bold", "start", "#455a64")
        x, y = 44, ly + 16
        for k, lab in kinds:
            w = max(kit.text_w(lab, 15.5) + 34, kit.text_w(kit.STYLE[k]["tag"], 11.5, True) + 46)
            if x + w > self.W - 30:
                x, y = 44, y + 64
            self.frame(k, x, y, w, 42)
            self.text(x + w / 2, y + 27, lab, 15.5, halo=kit.STYLE[k]["fill"] if kit.STYLE[k]["pattern"] else None)
            self.tag(k, x, y, w, 42)
            x += w + 22
        y += 78
        if arrows:
            self.text(44, y, "What an arrow means", 18, "bold", "start", "#455a64")
            ax = 44
            for k, lab in arrows:
                w = 110 + kit.text_w(lab, 14.5) + 26
                if ax + w > self.W - 30:
                    ax, y = 44, y + 40
                self.edge(k, [(ax + 4, y + 35), (ax + 96, y + 35)])
                self.label(k, ax + 112, y + 41, lab, anchor="start", plate=False)
                ax += w
            y += 78
        self.takeaway(y + 8, note)

    def legend_boxes(self, ly, note, kinds):
        self.legend(ly, note, kinds, None)

    def arrow_legend(self, ly, arrows, note):
        """Legend for figures that are not made of typed boxes (charts, UML packages): arrows only, then the take-away."""
        if not arrows:
            self.takeaway(ly + 30, note)
            return
        self.text(44, ly, "What an arrow means", 18, "bold", "start", "#455a64")
        ax = 44
        for k, lab in arrows:
            self.edge(k, [(ax + 4, ly + 35), (ax + 96, ly + 35)])
            self.label(k, ax + 112, ly + 41, lab, anchor="start", plate=False)
            ax += 112 + kit.text_w(lab, 14.5) + 40
        self.takeaway(ly + 90, note)

    def note(self, x, y, s, anchor="middle", size=15.5, color="#455a64"):
        self.text(x, y, s, size, "normal", anchor, color, "italic")

    def save(self, svg_path, png_path, grayscale_png=None):
        """Like kit.Canvas.save, with its own Chrome profile (several figure scripts may run at once) and one retry."""
        import os, subprocess, tempfile, time
        svg = self.svg()
        open(svg_path, "w").write(svg)
        with tempfile.TemporaryDirectory() as tmp:
            for out, css in [(png_path, ""), (grayscale_png, "filter:grayscale(1)")]:
                if not out:
                    continue
                html = os.path.join(tmp, "p.html")
                open(html, "w", encoding="utf-8").write(
                    f'<html><head><meta charset="utf-8"></head><body style="margin:0;{css}">{svg}</body></html>')
                for attempt in range(4):
                  try:
                    r = subprocess.run([kit.CHROME, "--headless=new", "--disable-gpu", "--hide-scrollbars", "--no-first-run",
                                        f"--user-data-dir={tmp}/profile{attempt}", "--force-device-scale-factor=2",
                                        f"--window-size={self.W},{self.H}", f"--screenshot={out}", f"file://{html}"],
                                       stderr=subprocess.DEVNULL, timeout=90)
                  except subprocess.TimeoutExpired:
                    continue
                  if r.returncode == 0 and os.path.exists(out):
                    break
                  time.sleep(2)
                else:
                    raise RuntimeError(f"Chrome failed for {out}")

    def done(self, fname: str, svg_dir=True):
        """Write figures/fig-chNN-<name>.png (and the SVG beside it) and a grayscale copy for the check."""
        FIG.joinpath("svg").mkdir(parents=True, exist_ok=True)
        SCRATCH.mkdir(parents=True, exist_ok=True)
        self.save(str(FIG / "svg" / fname.replace(".png", ".svg")), str(FIG / fname), str(SCRATCH / fname))
        print("wrote", FIG / fname)


def legend_arrows(*pairs):
    return list(pairs)


# ---- sequence diagrams (UML notation: head boxes, dashed lifelines, activation bars, open-arrow replies) --------------
class Seq(OttCanvas):
    """Actors are (key, title, kind); messages go top to bottom. call = solid + filled head, reply = dashed + open head,
    event = dotted + open head (asynchronous), loop = a self-call."""

    def __init__(self, W, H, actors, top=125, bottom=None, head_w=250, head_h=64):
        super().__init__(W, H)
        self.xs, self.top, self.hh = {}, top, head_h
        self.bottom = bottom if bottom is not None else H - 330
        n = len(actors)
        step = (W - 120) / n
        for i, (key, title, kind, *rest) in enumerate(actors):
            x = 60 + step * (i + 0.5)
            self.xs[key] = x
            self.box(x, top, title, rest[0] if rest else [], kind, w=min(head_w, step - 24), h=head_h, title_size=17)
        self._life_at = len(self.out)
        self.y = top + head_h / 2 + 46

    def finish(self, legend_note, kinds, arrows, gap=40):
        """Draw the lifelines down to the last message, then the legend; the canvas is sized to fit."""
        yb = self.y + 10
        lines = [f'<line x1="{x}" y1="{self.top + self.hh / 2}" x2="{x}" y2="{yb}" stroke="#607d8b" '
                 f'stroke-width="1.6" stroke-dasharray="6,5"/>' for x in self.xs.values()]
        self.out[self._life_at:self._life_at] = lines
        self.legend(yb + gap, legend_note, kinds, arrows)

    def _kind(self, k):
        return {"call": "path", "reply": "reply", "event": "supply"}[k]

    def msg(self, a, b, label, kind="call", dy=56, num=None):
        x1, x2 = self.xs[a], self.xs[b]
        d = 8 if x2 > x1 else -8
        self.edge(self._kind(kind), [(x1 + d, self.y), (x2 - d, self.y)], label, (x1 + x2) / 2, self.y - 9)
        if num is not None:
            self.num(min(x1, x2) + 30, self.y - 28, num, r=14)
        self.y += dy

    def selfcall(self, a, label, dy=82, kind="call"):
        x = self.xs[a]
        self.edge(self._kind(kind), [(x + 6, self.y), (x + 70, self.y), (x + 70, self.y + 34), (x + 8, self.y + 34)])
        self.text(x + 80, self.y + 20, label, 14.5, anchor="start")
        self.y += dy

    def mark(self, text, dy=60):
        """A note across the diagram: what the next messages do."""
        self.out.append(f'<rect x="40" y="{self.y - 18}" width="{self.W - 80}" height="30" fill="#f7f8fa" stroke="#cfd8dc"/>')
        self.text(self.W / 2, self.y + 3, text, 15.5, "bold", color="#455a64")
        self.y += dy

    def aside(self, a, text, dy=60, w=330):
        x = self.xs[a] + 14
        self.out.append(f'<rect x="{x}" y="{self.y - 20}" width="{w}" height="34" fill="#fff8e1" stroke="#8d6e00"/>')
        self.text(x + 10, self.y + 2, text, 14, anchor="start")
        self.y += dy

    def fragment(self, y0, y1, label, x0=40, x1=None):
        x1 = x1 or self.W - 40
        self.out.append(f'<rect x="{x0}" y="{y0}" width="{x1 - x0}" height="{y1 - y0}" fill="none" stroke="#263238" stroke-width="1.6"/>')
        tw = kit.text_w(label, 14.5, True) + 20
        self.out.append(f'<rect x="{x0}" y="{y0}" width="{tw}" height="24" fill="#ffffff" stroke="#263238" stroke-width="1.6"/>')
        self.text(x0 + 10, y0 + 17, label, 14.5, "bold", "start")


# ---- charts and other notations -----------------------------------------------------------------------------------------
def bars(c, x0, y0, w, h, cats, series, ymax, yticks, ytitle="", label_fmt="{:g}", group_gap=0.35, vlabels=True):
    """Grouped vertical bars. series = [(name, [values], style index)]. Bars differ by fill pattern, not by colour only."""
    c.out.append(f'<line x1="{x0}" y1="{y0 + h}" x2="{x0 + w}" y2="{y0 + h}" stroke="#263238" stroke-width="2"/>')
    c.out.append(f'<line x1="{x0}" y1="{y0}" x2="{x0}" y2="{y0 + h}" stroke="#263238" stroke-width="2"/>')
    for t in yticks:
        y = y0 + h - t / ymax * h
        c.out.append(f'<line x1="{x0}" y1="{y}" x2="{x0 + w}" y2="{y}" stroke="#cfd8dc" stroke-width="1" stroke-dasharray="3,4"/>')
        c.text(x0 - 10, y + 5, f"{t:g}", 14, anchor="end", color="#455a64")
    if ytitle:
        c.out.append(f'<text transform="translate({x0 - 52},{y0 + h / 2}) rotate(-90)" font-size="14.5" text-anchor="middle" fill="#455a64">{ytitle}</text>')
    n, m = len(cats), len(series)
    slot = w / n
    bw = slot * (1 - group_gap) / m
    for i, cat in enumerate(cats):
        gx = x0 + i * slot + slot * group_gap / 2
        for j, (name, vals, st) in enumerate(series):
            v = vals[i]
            bh = v / ymax * h
            fill, pat = SERIES[st]
            bx, by = gx + j * bw, y0 + h - bh
            if bh > 0:
                c.out.append(f'<rect x="{bx}" y="{by}" width="{bw - 3}" height="{bh}" fill="{fill}" stroke="#263238" stroke-width="1.6"/>')
                if pat:
                    c.out.append(f'<rect x="{bx}" y="{by}" width="{bw - 3}" height="{bh}" fill="url(#{pat})" stroke="none"/>')
            if vlabels and v > 0:
                c.text(bx + (bw - 3) / 2, by - 6, label_fmt.format(v), 13.5, "bold", color="#263238")
        c.text(x0 + i * slot + slot / 2, y0 + h + 24, cat, 14, color="#263238")
    # key
    kx = x0 + 10
    for j, (name, vals, st) in enumerate(series):
        fill, pat = SERIES[st]
        c.out.append(f'<rect x="{kx}" y="{y0 - 34}" width="26" height="16" fill="{fill}" stroke="#263238" stroke-width="1.4"/>')
        if pat:
            c.out.append(f'<rect x="{kx}" y="{y0 - 34}" width="26" height="16" fill="url(#{pat})"/>')
        c.text(kx + 34, y0 - 21, name, 14.5, anchor="start")
        kx += 34 + kit.text_w(name, 14.5) + 34


def hbars(c, x0, y0, w, rowh, rows, vmax, ticks, value_fmt="{:,}", style=0):
    """Horizontal bars: rows = [(label, value)]."""
    h = rowh * len(rows)
    c.out.append(f'<line x1="{x0}" y1="{y0}" x2="{x0}" y2="{y0 + h}" stroke="#263238" stroke-width="2"/>')
    for t in ticks:
        x = x0 + t / vmax * w
        c.out.append(f'<line x1="{x}" y1="{y0}" x2="{x}" y2="{y0 + h}" stroke="#cfd8dc" stroke-width="1" stroke-dasharray="3,4"/>')
        c.text(x, y0 + h + 22, f"{t:,}", 14, color="#455a64")
    fill, pat = SERIES[style]
    for i, (lab, v) in enumerate(rows):
        y = y0 + i * rowh + rowh * 0.15
        bh = rowh * 0.7
        c.text(x0 - 12, y + bh / 2 + 5, lab, 15.5, anchor="end")
        c.out.append(f'<rect x="{x0}" y="{y}" width="{v / vmax * w}" height="{bh}" fill="{fill}" stroke="#263238" stroke-width="1.6"/>')
        if pat:
            c.out.append(f'<rect x="{x0}" y="{y}" width="{v / vmax * w}" height="{bh}" fill="url(#{pat})"/>')
        c.text(x0 + v / vmax * w + 10, y + bh / 2 + 5, value_fmt.format(v), 15, "bold", "start")


def node3d(c, x, y, w, h, title, stereo, fill="#f7f8fa", depth=18):
    """UML deployment node: a cuboid with a stereotype and a name on its front face."""
    c.out.append(f'<polygon points="{x},{y} {x + depth},{y - depth} {x + w + depth},{y - depth} {x + w + depth},{y + h - depth} {x + w},{y + h} {x},{y + h}" '
                 f'fill="{fill}" stroke="#263238" stroke-width="2.2"/>')
    c.out.append(f'<rect x="{x}" y="{y}" width="{w}" height="{h}" fill="{fill}" stroke="#263238" stroke-width="2.2"/>')
    c.out.append(f'<line x1="{x + w}" y1="{y}" x2="{x + w + depth}" y2="{y - depth}" stroke="#263238" stroke-width="2.2"/>')
    c.text(x + 12, y + 22, f"\u00ab{stereo}\u00bb", 13.5, anchor="start", color="#455a64", style="italic")
    c.text(x + 12, y + 44, title, 17, "bold", "start")


def artifact(c, x, y, w, h, title, lines=(), kind="service"):
    """UML artifact: a typed box (kit look) with a folded-corner sign, stereotype in the first line."""
    c.box(x + w / 2, y + h / 2, title, list(lines), kind, w=w, h=h, title_size=15.5, line_gap=19)
    c.out.append(f'<path d="M{x + w - 30},{y + 8} h16 l8,8 v16 h-24 z M{x + w - 14},{y + 8} v8 h8" fill="#ffffff" stroke="#263238" stroke-width="1.4"/>')


def pyramid(c, cx, y_top, y_bot, w_top, w_bot, levels, gap=12, fills=None):
    """Stacked trapezoids, narrow at the top. levels = [(line1, line2)] from the top down. Returns each level's (y0, y1)."""
    n = len(levels)
    h = (y_bot - y_top - gap * (n - 1)) / n
    hw = lambda y: (w_top + (w_bot - w_top) * (y - y_top) / (y_bot - y_top)) / 2
    spans = []
    for i, (l1, l2) in enumerate(levels):
        y0 = y_top + i * (h + gap)
        y1 = y0 + h
        fill, pat = SERIES[[0, 1, 2, 3][i % 4]] if fills is None else fills[i]
        pts = f"{cx - hw(y0)},{y0} {cx + hw(y0)},{y0} {cx + hw(y1)},{y1} {cx - hw(y1)},{y1}"
        c.out.append(f'<polygon points="{pts}" fill="{fill}" stroke="#263238" stroke-width="2.4"/>')
        if pat:
            c.out.append(f'<polygon points="{pts}" fill="url(#{pat})" stroke="none"/>')
        c.text(cx, y0 + h / 2 - 4, l1, 19, "bold", halo=fill)
        c.text(cx, y0 + h / 2 + 22, l2, 16, halo=fill)
        spans.append((y0, y1))
    return spans
