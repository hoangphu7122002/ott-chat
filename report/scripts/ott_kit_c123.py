"""Figure kit for chapters 1 to 3: the servant-thesis kit (scripts/servant_kit/kit.py) with the ott-chat box kinds.

Box kinds differ in at least two channels besides colour (outline shape, border style, fill pattern, text tag):
  service   square, thick solid, no pattern      SERVICE  code we wrote and deploy
  client    round, dashed, dots                  CLIENT   a program the user runs
  external  square, dash-dot, cross-hatch        EXTERNAL a party we use but do not run
  store     cylinder, solid, horizontal lines    STORE    database, bucket or table
  queue     pill, thick solid, vertical lines    QUEUE    event bus or queue
  actor     pill, thin solid, no pattern         ACTOR    a person
  doc       square, short dashes, no pattern     DOC      a document, a rule or a stage label
  stage     chamfer, solid, no pattern           STAGE    a step of a process
Arrows: path (solid, triangle), supply (dotted, chevron), runtime (dash-dot, round heads, both ways),
event (dashed, hollow head).
Run chapter scripts with a Python that needs only the standard library; Chrome renders the SVG to PNG (2x).
"""
import os
import sys
import tempfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent / "servant_kit"))
import kit  # noqa: E402
from kit import Canvas, STYLE, ARROW, text_w, INK  # noqa: E402

STYLE.update({
    "service":  dict(fill="#e3f2fd", stroke="#1565c0", shape="square", dash="", width=3.0, pattern=None, tag="SERVICE"),
    "client":   dict(fill="#e8f5e9", stroke="#2e7d32", shape="round", dash="9,5", width=2.2, pattern="p-custom", tag="CLIENT"),
    "external": dict(fill="#ffebee", stroke="#c62828", shape="square", dash="14,4,2,4", width=2.2, pattern="p-reuse", tag="EXTERNAL"),
    "store":    dict(fill="#fff3e0", stroke="#e65100", shape="cyl", dash="", width=2.4, pattern="p-store", tag="STORE"),
    "queue":    dict(fill="#f3e5f5", stroke="#6a1b9a", shape="pill", dash="", width=3.0, pattern="p-queue", tag="QUEUE"),
    "actor":    dict(fill="#eceff1", stroke="#455a64", shape="pill", dash="", width=1.6, pattern=None, tag="ACTOR"),
    "doc":      dict(fill="#ffffff", stroke="#455a64", shape="square", dash="5,4", width=1.8, pattern=None, tag="DOC"),
    "could":    dict(fill="#ffffff", stroke="#78909c", shape="square", dash="2,5", width=2.0, pattern=None, tag="COULD"),
    "stage":    dict(fill="#fffde7", stroke="#827717", shape="chamfer", dash="", width=2.4, pattern=None, tag="STAGE"),
})
ARROW["event"] = dict(col="#6a1b9a", w=2.4, dash="12,6", head="hollow", both=False, prefix="", bold=False, italic=True)

LEG = {"service": "Service we wrote", "client": "Client program", "external": "External party", "store": "Data store",
       "queue": "Event bus or queue", "actor": "Person", "doc": "Document or rule", "stage": "Step of a process", "could": "Could-have"}
ARR = {"path": "request or main path", "supply": "reads, uses, evidence", "runtime": "two-way connection",
       "event": "asynchronous event"}

FIG = Path(__file__).resolve().parent.parent / "figures"
GRAY = Path(os.environ.get("KIT_GRAY", str(Path(tempfile.gettempdir()) / "ott-kit-gray")))  # grayscale copies for the readability check


class Fig(Canvas):
    tag_size = 12.5

    def __init__(self, num, name, sub, W=1100, H=600):
        super().__init__(W, H)
        self.title(f"{name}", sub)
        self.num = num

    def defs(self):
        d = Canvas.defs()
        extra = ('<pattern id="p-store" width="8" height="8" patternUnits="userSpaceOnUse"><line x1="0" y1="4" x2="8" y2="4" stroke="#6d6d6d" stroke-width="1.1" opacity="0.45"/></pattern>'
                 '<pattern id="p-queue" width="8" height="8" patternUnits="userSpaceOnUse"><line x1="4" y1="0" x2="4" y2="8" stroke="#6d6d6d" stroke-width="1.1" opacity="0.45"/></pattern>')
        return d.replace("</defs>", extra + "</defs>", 1)

    def legend_block(self, ly, kinds, arrows, note):
        """Wrapping legend. kinds: list of kind names; arrows: list of arrow kind names. Sets self.H."""
        W = self.W
        self.text(44, ly, "What a box is", 17, "bold", "start", "#455a64")
        x, y = 44, ly + 12
        for it in kinds:
            k, lab, tg = (it, LEG[it], None) if isinstance(it, str) else (tuple(it) + (None,))[:3]
            w = max(text_w(lab, 14) + 30, text_w(tg or STYLE[k]["tag"], 12.5, True) + 40)
            if x + w > W - 30:
                x, y = 44, y + 58
            self.frame(k, x, y, w, 36)
            self.text(x + w / 2, y + 23, lab, 14, halo=STYLE[k]["fill"] if STYLE[k]["pattern"] else None)
            self.tag(k, x, y, w, 36, text=tg)
            x += w + 22
        ay = y + 80
        if not arrows:
            self.text(44, ay - 4, "What an arrow means: no arrows in this figure.", 15, "normal", "start", "#455a64", "italic")
            self.text(44, ay + 34, note, 15.5, "bold", "start", "#37474f")
            self.H = ay + 56
            return
        self.text(44, ay, "What an arrow means", 17, "bold", "start", "#455a64")
        ax = 44
        for it in arrows:
            k, lab = (it, ARR[it]) if isinstance(it, str) else it
            self.edge(k, [(ax + 4, ay + 28), (ax + 80, ay + 28)])
            self.label(k, ax + 92, ay + 33, lab, anchor="start", plate=False)
            ax += 92 + text_w(lab, 14.5, ARROW[k]["bold"]) + 38
        self.text(44, ay + 74, note, 15.5, "bold", "start", "#37474f")
        self.H = ay + 96

    def save_fig(self, name):
        FIG.mkdir(exist_ok=True)
        (FIG / "svg").mkdir(exist_ok=True)
        GRAY.mkdir(parents=True, exist_ok=True)
        import time
        for attempt in range(4):  # headless Chrome sometimes fails when another run starts at the same moment
            try:
                Canvas.save(self, str(FIG / "svg" / (name + ".svg")), str(FIG / (name + ".png")), str(GRAY / (name + ".png")))
                break
            except Exception:
                time.sleep(2 + attempt)
        else:
            raise RuntimeError("chrome failed for " + name)
        print("wrote", name)

    # ---- helpers for hand placement
    def bar(self, x, y, w, h, fill="#bdbdbd", stroke="#263238", dash="", pattern=None, sw=1.8):
        d = f' stroke-dasharray="{dash}"' if dash else ""
        self.out.append(f'<rect x="{x}" y="{y}" width="{w}" height="{h}" fill="{fill}" stroke="{stroke}" stroke-width="{sw}"{d}/>')
        if pattern:
            self.out.append(f'<rect x="{x}" y="{y}" width="{w}" height="{h}" fill="url(#{pattern})" stroke="none"/>')

    def note(self, x, y, s, size=14.5, anchor="start", color="#455a64", bold=False, italic=True):
        self.text(x, y, s, size, "bold" if bold else "normal", anchor, color, "italic" if italic else "normal")

    def legend_bars(self, ly, items, arrows, note, head="What a bar is"):
        """Legend for chart-like figures. items: (fill, dash, pattern, label)."""
        self.text(44, ly, head, 17, "bold", "start", "#455a64")
        x, y = 44, ly + 12
        for fill, dash, pat, lab in items:
            w = text_w(lab, 14) + 70
            if x + w > self.W - 30:
                x, y = 44, y + 50
            self.bar(x, y + 2, 40, 28, fill=fill, dash=dash, pattern=pat)
            self.text(x + 52, y + 23, lab, 14, anchor="start")
            x += w + 20
        ay = y + 76
        if not arrows:
            self.text(44, ay - 4, "What an arrow means: no arrows in this figure.", 15, "normal", "start", "#455a64", "italic")
            self.text(44, ay + 34, note, 15.5, "bold", "start", "#37474f")
            self.H = ay + 56
            return
        self.text(44, ay, "What an arrow means", 17, "bold", "start", "#455a64")
        ax = 44
        for it in arrows:
            k, lab = (it, ARR[it]) if isinstance(it, str) else it
            self.edge(k, [(ax + 4, ay + 28), (ax + 80, ay + 28)])
            self.label(k, ax + 92, ay + 33, lab, anchor="start", plate=False)
            ax += 92 + text_w(lab, 14.5, ARROW[k]["bold"]) + 38
        self.text(44, ay + 74, note, 15.5, "bold", "start", "#37474f")
        self.H = ay + 96
