"""Shared figure style for chapters 8-10 (servant-thesis / Triton look).

matplotlib, DejaVu Sans, rounded boxes with a thick dark outline, light grey / light green / cream fills,
dashed boxes for context, dark arrows, short italic notes, white background, 1200 px wide.
Every figure stays readable without colour: meaning is carried by the box fill (grey / green / cream /
white), the outline (solid / dashed), hatching and the text itself.

Run with a Python that has matplotlib, for example  ~/Triton/.venv/bin/python report/scripts/ch08_figs.py
"""
from __future__ import annotations

from pathlib import Path

import matplotlib

matplotlib.use("Agg")
import matplotlib.pyplot as plt  # noqa: E402
from matplotlib.patches import FancyArrowPatch, FancyBboxPatch  # noqa: E402

FIGDIR = Path(__file__).resolve().parent.parent / "figures"
DATADIR = Path(__file__).resolve().parent / "data"

GREY = "#F2F2F2"
GREEN = "#E2EEDA"
CREAM = "#FFF8E5"
WHITE = "#FFFFFF"
INK = "#333333"
MUTED = "#666666"

plt.rcParams.update({
    "font.family": "DejaVu Sans",
    "figure.dpi": 100,
    "savefig.dpi": 100,
    "axes.edgecolor": INK,
    "axes.linewidth": 1.4,
    "axes.facecolor": "white",
    "figure.facecolor": "white",
    "text.color": "black",
})


def canvas(w: float = 12.0, h: float = 6.0, units_w: float = 1200, units_h: float | None = None):
    """A figure whose axes use pixel-like units: x right 0..units_w, y DOWN 0..units_h."""
    if units_h is None:
        units_h = units_w * h / w
    fig = plt.figure(figsize=(w, h))
    ax = fig.add_axes([0, 0, 1, 1])
    ax.set_xlim(0, units_w)
    ax.set_ylim(units_h, 0)
    ax.axis("off")
    return fig, ax


def box(ax, x, y, w, h, title=None, body=None, fill=GREY, dashed=False, fs_title=14, fs_body=12,
        italic_last=False, align="center", lw=2.0, hatch=None):
    """Rounded box. `title` is bold, `body` a list of lines (or one string). `italic_last` italicises the last line."""
    ax.add_patch(FancyBboxPatch((x, y), w, h, boxstyle="round,pad=0,rounding_size=10", fc=fill, ec=INK,
                                lw=lw, ls=(0, (5, 3)) if dashed else "-", hatch=hatch, zorder=2))
    lines = [] if body is None else ([body] if isinstance(body, str) else list(body))
    n_body = len(lines)
    lh = fs_body * 1.9  # line height in data units (about 1 unit = 1 px at 100 dpi, 1 pt = 1.39 px)
    th = fs_title * 2.0 if title else 0
    total = th + n_body * lh
    cy = y + h / 2 - total / 2
    tx = x + w / 2 if align == "center" else x + 16
    ha = "center" if align == "center" else "left"
    if title:
        ax.text(tx, cy + th / 2, title, ha=ha, va="center", fontsize=fs_title, fontweight="bold", zorder=3)
    for i, line in enumerate(lines):
        it = italic_last and i == n_body - 1
        ax.text(tx, cy + th + (i + 0.5) * lh, line, ha=ha, va="center", fontsize=fs_body,
                fontstyle="italic" if it else "normal", zorder=3)


def arrow(ax, p1, p2, dashed=False, rad=0.0, lw=2.0, style="-|>", ms=18):
    ax.add_patch(FancyArrowPatch(p1, p2, arrowstyle=style, mutation_scale=ms, lw=lw, color=INK,
                                 ls=(0, (5, 3)) if dashed else "-", connectionstyle=f"arc3,rad={rad}",
                                 shrinkA=0, shrinkB=0, zorder=4))


def line(ax, pts, dashed=False, lw=2.0):
    xs, ys = zip(*pts)
    ax.plot(xs, ys, color=INK, lw=lw, ls=(0, (5, 3)) if dashed else "-", zorder=4, solid_capstyle="butt")


def note(ax, x, y, s, fs=12, ha="center", color=MUTED, italic=True, bold=False):
    ax.text(x, y, s, ha=ha, va="center", fontsize=fs, fontstyle="italic" if italic else "normal",
            fontweight="bold" if bold else "normal", color=color, zorder=5)


def label(ax, x, y, s, fs=12, ha="center", bold=False):
    ax.text(x, y, s, ha=ha, va="center", fontsize=fs, fontweight="bold" if bold else "normal", zorder=5)


def save(fig, name: str):
    FIGDIR.mkdir(parents=True, exist_ok=True)
    out = FIGDIR / name
    fig.savefig(out, dpi=100, facecolor="white")
    plt.close(fig)
    print("wrote", out)
