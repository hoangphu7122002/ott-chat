"""Shared drawing kit for the hand-placed architecture diagrams.

Every kind is told apart WITHOUT colour (approved 2026-10-19, design/proposals/2026-10-19/diagrams-colour-independent.md):
- box kind  = outline shape + border style + fill pattern + text tag (AI / RULE / CONFIG / EXTERNAL / HUMAN)
- arrow kind = line style + arrowhead shape (+ head count) + label style/prefix ("<->", "loop:")
- phase     = chip style (solid / outlined / dashed outline) + bracketed inline tags [NOW] [TT2] [THESIS]
Colour (the old hues) stays as a redundant extra. Every pair of kinds differs in at least two non-colour channels.
`legacy = True` on a Canvas subclass keeps the old colour-only arrows (used by rep_kit.py, paper-derived figures)."""
from html import escape
from pathlib import Path
import os, re, subprocess, tempfile

# ---- box kinds -------------------------------------------------------------------------------------------
STYLE = {
    "ai":     dict(fill="#fff3c4", stroke="#f9a825", shape="chamfer", dash="",         width=2.4, pattern="p-ai",     tag="AI"),
    "rule":   dict(fill="#e3f2fd", stroke="#1565c0", shape="square",  dash="",         width=3.0, pattern=None,       tag="RULE"),
    "custom": dict(fill="#e8f5e9", stroke="#2e7d32", shape="round",   dash="9,5",      width=2.2, pattern="p-custom", tag="CONFIG"),
    "reuse":  dict(fill="#ffebee", stroke="#c62828", shape="square",  dash="14,4,2,4", width=2.2, pattern="p-reuse",  tag="EXTERNAL"),
    "human":  dict(fill="#eceff1", stroke="#455a64", shape="pill",    dash="",         width=1.6, pattern=None,       tag="HUMAN"),
}
# legacy view (fill, stroke): kept so older callers (rep_kit.py) keep working
FILL = {k: (v["fill"], v["stroke"]) for k, v in STYLE.items()}

# ---- arrow kinds -----------------------------------------------------------------------------------------
ARROW = {
    "path":    dict(col="#263238", w=3.2, dash="",         head="tri",     both=False, prefix="",     bold=True,  italic=False),
    "supply":  dict(col="#607d8b", w=2.0, dash="0.1,6",    head="chevron", both=False, prefix="",     bold=False, italic=True),
    "runtime": dict(col="#1565c0", w=2.6, dash="14,5,2,5", head="dot",     both=True,  prefix="<-> ", bold=True,  italic=False),
    "learn":   dict(col="#8e24aa", w=2.4, dash="12,7",     head="hollow",  both=False, prefix="loop: ", bold=False, italic=True),
}
# legacy view (colour, width, dash) as before the change
EDGE = {"path": ("#263238", 3.2, ""), "supply": ("#78909c", 1.8, ""),
        "runtime": ("#1565c0", 2.6, ""), "learn": ("#8e24aa", 2.4, "8,6")}

# ---- phases ----------------------------------------------------------------------------------------------
PHASE = {"now": ("#2e7d32", "NOW"), "TT2": ("#1565c0", "TT2"), "thesis": ("#bf360c", "THESIS")}

INK = "#263238"        # neutral label colour
CHROME = os.environ.get("CHROME", "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome")
ICONS = Path(__file__).with_name("icons")


_NARROW = {**dict.fromkeys("ijl.,:;|!'", 0.28), **dict.fromkeys(" ", 0.28), **dict.fromkeys("ft/()[]-", 0.33), "r": 0.39}
_WIDE = {**dict.fromkeys("mwMW", 0.86), **dict.fromkeys("—→&", 0.85)}


def text_w(s, size, bold=False):
    """Rendered width of a string in Helvetica-like fonts (em widths per character class)."""
    em = sum(_NARROW.get(ch) or _WIDE.get(ch) or (0.72 if ch.isupper() else 0.58) for ch in s)
    return em * size * (1.0 if bold else 0.93)


class Canvas:
    legacy = False
    tag_size = 11.5   # px of the kind tag; larger canvases (report figures) raise it

    def __init__(self, W, H):
        self.W, self.H, self.out = W, H, []

    # ---- text ------------------------------------------------------------------------------------------
    def text(self, x, y, s, size=17, weight="normal", anchor="middle", color="#1b1b1b", style="normal", halo=None):
        h = f' paint-order="stroke" stroke="{halo}" stroke-width="4" stroke-linejoin="round"' if halo else ""
        self.out.append(f'<text x="{x}" y="{y}" font-size="{size}" font-weight="{weight}" font-style="{style}" '
                        f'text-anchor="{anchor}" fill="{color}"{h}>{escape(s)}</text>')

    def rich(self, x, y, s, size=14.5, anchor="middle", color="#37474f", halo=None):
        """A line where [now] / [TT2] / [thesis] become bracketed bold caps: [NOW] [TT2] [THESIS]."""
        parts = []
        for tok in re.split(r"(\[(?:now|TT2|thesis)\])", s):
            if not tok:
                continue
            m = re.fullmatch(r"\[(now|TT2|thesis)\]", tok)
            if m:
                col, lab = PHASE[m.group(1)]
                parts.append(f'<tspan fill="{col}" font-weight="bold" font-size="{size - 2}">[{lab}]</tspan>')
            else:
                parts.append(f'<tspan>{escape(tok)}</tspan>')
        h = f' paint-order="stroke" stroke="{halo}" stroke-width="4" stroke-linejoin="round"' if halo else ""
        self.out.append(f'<text x="{x}" y="{y}" font-size="{size}" text-anchor="{anchor}" fill="{color}"{h}>{"".join(parts)}</text>')

    def icon(self, name, x, y, size=26, color="#263238"):
        """Lucide icon (ISC) from icons/<name>.svg, top-left at (x, y)."""
        body = ICONS.joinpath(f"{name}.svg").read_text()
        inner = re.search(r"<svg[^>]*>(.*)</svg>", body, re.S).group(1)
        self.out.append(f'<g transform="translate({x},{y}) scale({size / 24})" fill="none" stroke="{color}" stroke-width="2" '
                        f'stroke-linecap="round" stroke-linejoin="round">{inner}</g>')

    # ---- boxes -----------------------------------------------------------------------------------------
    @staticmethod
    def _shape_of(kind, shape):
        if shape in (None, "rect"):
            return STYLE[kind]["shape"]
        return shape

    @staticmethod
    def _outline(shape, x, y, w, h):
        """SVG element(s) (without paint) for one outline. Returns a list of tag strings with a {p} slot for paint."""
        if shape == "cyl":
            return [f'<path d="M{x},{y+10} a{w/2},10 0 0,0 {w},0 v{h-20} a{w/2},10 0 0,1 {-w},0 z" {{p}}/>',
                    f'<ellipse cx="{x + w/2}" cy="{y+10}" rx="{w/2}" ry="10" {{p}}/>']
        if shape == "chamfer":
            c = 10
            pts = [(x+c, y), (x+w-c, y), (x+w, y+c), (x+w, y+h-c), (x+w-c, y+h), (x+c, y+h), (x, y+h-c), (x, y+c)]
            return ['<polygon points="' + " ".join(f"{a},{b}" for a, b in pts) + '" {p}/>']
        rx = {"square": 0, "round": min(18, h / 2), "pill": h / 2}.get(shape, 8)
        return [f'<rect x="{x}" y="{y}" width="{w}" height="{h}" rx="{rx}" {{p}}/>']

    def frame(self, kind, x, y, w, h, shape=None):
        """Outline of a box of this kind: base fill, pattern on top, then the border."""
        st = STYLE[kind]; shape = self._shape_of(kind, shape)
        dash = f' stroke-dasharray="{st["dash"]}"' if st["dash"] else ""
        for el in self._outline(shape, x, y, w, h):
            self.out.append(el.format(p=f'fill="{st["fill"]}" stroke="none"'))
            if st["pattern"]:
                self.out.append(el.format(p=f'fill="url(#{st["pattern"]})" stroke="none"'))
            self.out.append(el.format(p=f'fill="none" stroke="{st["stroke"]}" stroke-width="{st["width"]}"{dash}'))

    def tag(self, kind, x, y, w, h, shape=None, text=None, center=False, side="left"):
        """Kind tag: flat white label straddling the bottom-left (or bottom-right) border."""
        shape = self._shape_of(kind, shape); s = text or STYLE[kind]["tag"]
        ts = self.tag_size; th = ts * 1.4
        tw = text_w(s, ts, True) + 10
        if center:
            tx = x + w / 2 - tw / 2
        else:
            inset = {"chamfer": 16, "pill": h / 2, "cyl": max(14, w * 0.12), "round": 16}.get(shape, 12)
            tx = x + inset if side == "left" else x + w - inset - tw
        by = y + h - (3 if shape == "cyl" else 0)
        self.out.append(f'<rect x="{tx}" y="{by - th/2}" width="{tw}" height="{th}" fill="#ffffff" stroke="{INK}" stroke-width="1"/>')
        self.text(tx + tw / 2, by + ts * 0.33, s, ts, "bold", color=INK)

    def box(self, cx, cy, title, lines, kind, w=240, h=84, shape="rect", tag=True, tag_text=None,
            phase=None, ico=None, title_size=18, line_gap=21, tag_side="left"):
        """shape: "rect" (= the kind's own outline) · "cyl" (store) · or an explicit outline name.
        Lines may carry [now] / [TT2] / [thesis] inline tags. phase → chip top-left; ico → icon left of the title."""
        x, y = cx - w / 2, cy - h / 2
        shape = self._shape_of(kind, shape)
        self.frame(kind, x, y, w, h, shape)
        halo = STYLE[kind]["fill"] if STYLE[kind]["pattern"] else None
        n = 1 + len(lines); top = cy - (n - 1) * line_gap / 2 + 6 + (9 if shape == "cyl" else 0)
        tx = cx + (17 if ico else 0)
        self.text(tx, top, title, title_size, "bold", halo=halo)
        if ico:
            self.icon(ico, tx - text_w(title, title_size, True) / 2 - 34, top - 21)
        for i, l in enumerate(lines):
            self.rich(cx, top + line_gap * (i + 1), l, halo=halo)
        if tag:
            self.tag(kind, x, y, w, h, shape, tag_text, side=tag_side)
        if phase:
            self.chip(x + 10, y - 11 + (10 if shape == "cyl" else 0), phase)

    def group(self, x0, y0, x1, y1, caption=None):
        """Dotted container around boxes that belong together (no fill, square corners)."""
        self.out.append(f'<rect x="{x0}" y="{y0}" width="{x1-x0}" height="{y1-y0}" fill="none" stroke="#455a64" '
                        f'stroke-width="1.5" stroke-dasharray="1,4" stroke-linecap="round"/>')
        if caption:
            tw = text_w(caption, 14.5, True) + 14
            cx = (x0 + x1) / 2
            self.out.append(f'<rect x="{cx - tw/2}" y="{y0 - 11}" width="{tw}" height="20" fill="#f7f8fa"/>')
            self.text(cx, y0 + 5, caption, 14.5, "bold", color=INK)

    def chip(self, x, y, phase):
        """Phase chip: NOW solid dark · TT2 white with solid border · THESIS white with dashed border."""
        col, lab = PHASE[phase]
        w = 14 + 8.6 * len(lab)
        if phase == "now":
            self.out.append(f'<rect x="{x}" y="{y}" width="{w}" height="22" rx="11" fill="{col}" stroke="#ffffff" stroke-width="2"/>')
            self.text(x + w / 2, y + 16, lab, 12.5, "bold", color="#ffffff")
        else:
            dash = ' stroke-dasharray="4,3"' if phase == "thesis" else ""
            self.out.append(f'<rect x="{x}" y="{y}" width="{w}" height="22" rx="11" fill="#ffffff" stroke="{col}" stroke-width="2"{dash}/>')
            self.text(x + w / 2, y + 16, lab, 12.5, "bold", color=col)

    # ---- arrows ----------------------------------------------------------------------------------------
    def label(self, kind, x, y, s, anchor="middle", plate=True, prefix=True):
        """Arrow label in the kind's style: neutral ink, bold (path/runtime) or italic (supply/learn), prefix."""
        a = ARROW[kind]
        s = (a["prefix"] if prefix else "") + s
        if plate:
            tw = text_w(s, 14.5, a["bold"]) + 14
            x0 = {"middle": x - tw / 2, "start": x - 7, "end": x - tw + 7}[anchor]
            self.out.append(f'<rect x="{x0}" y="{y - 15}" width="{tw}" height="21" rx="4" fill="#ffffff" opacity="0.92"/>')
        self.text(x, y, s, 14.5, "bold" if a["bold"] else "normal", anchor,
                  INK if kind != "supply" else "#37474f", "italic" if a["italic"] else "normal")

    def edge(self, kind, pts, label=None, lx=None, ly=None, both=False):
        d = "M" + " L".join(f"{x},{y}" for x, y in pts)
        if self.legacy:
            col, w, dash = EDGE[kind]
            m = f"url(#lh-{kind})"
            self.out.append(f'<path d="{d}" fill="none" stroke="{col}" stroke-width="{w}" '
                            + (f'stroke-dasharray="{dash}" ' if dash else "")
                            + f'marker-end="{m}"' + (f' marker-start="{m}"' if both else "") + "/>")
            if label:
                tw = 7.6 * len(label) + 14
                self.out.append(f'<rect x="{lx - tw/2}" y="{ly - 15}" width="{tw}" height="21" rx="4" fill="#ffffff" opacity="0.92"/>')
                self.text(lx, ly, label, 14.5, "bold" if kind in ("path", "runtime") else "normal",
                          color=col if kind != "supply" else "#455a64")
            return
        a = ARROW[kind]; both = both or a["both"]
        m = f"url(#h-{kind})"
        cap = "round" if kind == "supply" else "butt"
        self.out.append(f'<path d="{d}" fill="none" stroke="{a["col"]}" stroke-width="{a["w"]}" stroke-linecap="{cap}" '
                        + (f'stroke-dasharray="{a["dash"]}" ' if a["dash"] else "")
                        + f'marker-end="{m}"' + (f' marker-start="{m}"' if both else "") + "/>")
        if label:
            self.label(kind, lx, ly, label)

    def line(self, pts, kind="supply"):
        d = "M" + " L".join(f"{x},{y}" for x, y in pts)
        if self.legacy:
            col, w, dash = EDGE[kind]
        else:
            a = ARROW[kind]; col, w, dash = a["col"], a["w"], a["dash"]
        cap = "round" if kind == "supply" else "butt"
        self.out.append(f'<path d="{d}" fill="none" stroke="{col}" stroke-width="{w}" stroke-linecap="{cap}"'
                        + (f' stroke-dasharray="{dash}"' if dash else "") + "/>")

    # ---- misc ------------------------------------------------------------------------------------------
    def band(self, y0, y1, title):
        self.out.append(f'<rect x="20" y="{y0}" width="{self.W-40}" height="{y1-y0}" rx="14" fill="#f7f8fa" stroke="#cfd8dc"/>')
        self.text(44, y0 + 30, title, 19, "bold", "start", "#455a64")

    def badge(self, cx, cy, r=17, ring=True):
        """Person icon: a human MAY step in here (never required). White ring + black outer ring for print."""
        self.out.append(f'<circle cx="{cx}" cy="{cy}" r="{r}" fill="#455a64" stroke="#ffffff" stroke-width="2.5"/>')
        if ring:
            self.out.append(f'<circle cx="{cx}" cy="{cy}" r="{r + 2}" fill="none" stroke="#000000" stroke-width="1.5"/>')
        self.out.append(f'<circle cx="{cx}" cy="{cy - r*0.28}" r="{r*0.27}" fill="#ffffff"/>')
        self.out.append(f'<path d="M{cx - r*0.5},{cy + r*0.55} a{r*0.5},{r*0.42} 0 0,1 {r},0 z" fill="#ffffff"/>')

    def title(self, s, sub):
        self.text(44, 40, s, 26, "bold", "start", "#263238")
        self.text(44, 66, sub, 15.5, "normal", "start", "#607d8b", "italic")

    LEGEND_KINDS = [("ai", "AI — uses an LLM"), ("rule", "Rule-based — deterministic code"),
                    ("custom", "Reused, customizable"), ("reuse", "Reused as-is / external"), ("human", "Human")]
    LEGEND_ARROWS = [("path", "the main path"), ("supply", "uses / supplies"),
                     ("runtime", "two-way, at runtime"), ("learn", "learning loop")]
    LEGEND_PHASES = [("now", "built and running today"), ("TT2", "Internship 2 (by early Dec 2026)"), ("thesis", "thesis (2027)")]

    def legend(self, ly, note, badge_label="a human MAY step in here (never required)", phases=False,
               kinds=None, arrows=None, phase_labels=None, phase_note=None):
        """Mini boxes (outline + pattern + tag, text inside), optional phase row, mini arrows with their heads.
        Height: ~190 (note at ly+180); with phases=True ~255 (note at ly+245)."""
        self.text(44, ly, "What a box is", 18, "bold", "start", "#455a64")
        x = 44
        for k, lab in (kinds or self.LEGEND_KINDS):
            w = max(text_w(lab, 15.5) + 34, text_w(STYLE[k]["tag"], 11.5, True) + 46)
            self.frame(k, x, ly + 14, w, 40)
            self.text(x + w / 2, ly + 39, lab, 15.5, halo=STYLE[k]["fill"] if STYLE[k]["pattern"] else None)
            self.tag(k, x, ly + 14, w, 40)
            x += w + 26
        self.badge(x + 17, ly + 34)
        self.text(x + 46, ly + 40, badge_label, 15.5, anchor="start")
        ay = ly + 90
        if phases:
            self.text(44, ay, "When it ships", 18, "bold", "start", "#455a64")
            for i, (ph, lab) in enumerate(phase_labels or self.LEGEND_PHASES):
                px = 44 + i * 420
                self.chip(px, ay + 14, ph)
                self.text(px + 92, ay + 31, lab, 15.5, anchor="start")
            self.text(44 + 3 * 420, ay + 31, phase_note or "chip = when the box first works · inline tag [NOW] [TT2] [THESIS] = when that part arrives",
                      15, anchor="start", color="#546e7a")
            ay += 65
        self.text(44, ay, "What an arrow means", 18, "bold", "start", "#455a64")
        for i, (k, lab) in enumerate(arrows or self.LEGEND_ARROWS):
            ax = 44 + i * 330
            self.edge(k, [(ax + 4, ay + 35), (ax + 96, ay + 35)])
            self.label(k, ax + 112, ay + 41, lab, anchor="start", plate=False)
        if note:
            self.text(44, ay + 90, note, 16, "bold", "start", "#37474f")

    # ---- output ----------------------------------------------------------------------------------------
    @staticmethod
    def defs():
        d = ["<defs>"]
        # fill patterns (light grey lines so text on top stays readable)
        d.append('<pattern id="p-ai" width="8" height="8" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">'
                 '<line x1="0" y1="0" x2="0" y2="8" stroke="#6d6d6d" stroke-width="1.3" opacity="0.5"/></pattern>')
        d.append('<pattern id="p-custom" width="9" height="9" patternUnits="userSpaceOnUse">'
                 '<circle cx="4.5" cy="4.5" r="1.3" fill="#5a5a5a" opacity="0.55"/></pattern>')
        d.append('<pattern id="p-reuse" width="10" height="10" patternUnits="userSpaceOnUse">'
                 '<path d="M0,0 L10,10 M10,0 L0,10" stroke="#6d6d6d" stroke-width="1.1" opacity="0.5"/></pattern>')
        # arrowheads (orient auto-start-reverse: the same marker works at both ends)
        heads = {
            "tri":     ('<path d="M0,0 L10,5 L0,10 z" fill="{c}"/>', 16, 9),
            "chevron": ('<path d="M1.5,1 L9,5 L1.5,9" fill="none" stroke="{c}" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/>', 14, 9),
            "dot":     ('<circle cx="5" cy="5" r="4" fill="{c}"/>', 12, 9),
            "hollow":  ('<path d="M1,1 L9.2,5 L1,9 z" fill="#ffffff" stroke="{c}" stroke-width="1.4" stroke-linejoin="round"/>', 17, 9),
        }
        for k, a in ARROW.items():
            body, size, ref = heads[a["head"]]
            d.append(f'<marker id="h-{k}" viewBox="0 0 10 10" refX="{ref}" refY="5" markerWidth="{size}" markerHeight="{size}" '
                     f'markerUnits="userSpaceOnUse" orient="auto-start-reverse">{body.format(c=a["col"])}</marker>')
        for k, (col, w, _) in EDGE.items():       # legacy heads
            d.append(f'<marker id="lh-{k}" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="14" markerHeight="14" '
                     f'markerUnits="userSpaceOnUse" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" fill="{col}"/></marker>')
        d.append("</defs>")
        return "".join(d)

    def svg(self):
        return (f'<svg xmlns="http://www.w3.org/2000/svg" width="{self.W}" height="{self.H}" viewBox="0 0 {self.W} {self.H}" '
                f'font-family="Inter, Helvetica, Arial, sans-serif">' + self.defs()
                + f'<rect width="{self.W}" height="{self.H}" fill="#ffffff"/>' + "".join(self.out) + "</svg>")

    def save(self, svg_path, png_path, grayscale_png=None):
        """Write the SVG and screenshot it (2x) with system Chrome. grayscale_png: also write a grayscale copy."""
        svg = self.svg()
        open(svg_path, "w", encoding="utf-8").write(svg)
        with tempfile.TemporaryDirectory() as tmp:
            for out, css in [(png_path, ""), (grayscale_png, "filter:grayscale(1)")]:
                if not out:
                    continue
                html = os.path.join(tmp, "p.html")
                open(html, "w", encoding="utf-8").write(
                    f'<html><head><meta charset="utf-8"></head><body style="margin:0;{css}">{svg}</body></html>')
                subprocess.run([CHROME, "--headless=new", f"--user-data-dir={tmp}", "--disable-gpu", "--hide-scrollbars", "--force-device-scale-factor=2",
                                f"--window-size={self.W},{self.H}", f"--screenshot={out}", Path(html).as_uri()],
                               stderr=subprocess.DEVNULL, check=True)
