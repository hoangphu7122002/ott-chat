"""Shared figure style for the ott-chat report (servant-thesis / Triton look).

Box and arrow helpers copied from triton_style_example.py and extended. Run the chapter scripts with a Python that has
matplotlib, for example:  ~/Triton/.venv/bin/python report/scripts/ch01_figs.py
Outputs go to report/figures/.
"""
from pathlib import Path

import matplotlib

matplotlib.use("Agg")
import matplotlib.pyplot as plt  # noqa: E402
from matplotlib.patches import FancyArrowPatch, FancyBboxPatch  # noqa: E402

FIG = Path(__file__).resolve().parent.parent / "figures"
GREY, GREEN, CREAM, WHITE, DARK = "#F2F2F2", "#E2F0D9", "#FFF7E6", "#FFFFFF", "#333333"
NOTE = "#666666"

plt.rcParams.update(
    {
        "font.family": "DejaVu Sans",
        "figure.facecolor": "white",
        "axes.facecolor": "white",
        "savefig.facecolor": "white",
        "font.size": 9,
        "axes.titlesize": 9.5,
        "axes.labelsize": 9,
        "xtick.labelsize": 8.5,
        "ytick.labelsize": 8.5,
        "axes.spines.top": False,
        "axes.spines.right": False,
        "figure.dpi": 100,
        "savefig.dpi": 175,
        "savefig.bbox": "tight",
        "savefig.pad_inches": 0.05,
    }
)


def canvas(w, h, figw=6.8):
    """A blank axes in data units 0..w x 0..h, drawn at figw inches wide."""
    fig, ax = plt.subplots(figsize=(figw, figw * h / w))
    ax.set_xlim(0, w)
    ax.set_ylim(0, h)
    ax.axis("off")
    fig.subplots_adjust(0, 0, 1, 1)
    return fig, ax


def box(ax, x, y, w, h, text="", fc=GREY, ec=DARK, fs=7.6, bold=False, ls="-", lw=1.4, italic=False, color="#000000", rs=1.0):
    ax.add_patch(FancyBboxPatch((x, y), w, h, boxstyle=f"round,pad=0,rounding_size={rs}", fc=fc, ec=ec, lw=lw, ls=ls))
    if text:
        ax.text(x + w / 2, y + h / 2, text, ha="center", va="center", fontsize=fs, fontweight="bold" if bold else "normal",
                style="italic" if italic else "normal", linespacing=1.3, color=color)


def card(ax, x, y, w, h, title, body="", note="", fc=GREY, ls="-", fs=8.0, bfs=6.9, nfs=6.9):
    """Box with bold title, a body line and an italic note (the Triton study-map card)."""
    box(ax, x, y, w, h, fc=fc, ls=ls)
    n = 1 + (1 if body else 0) + (1 if note else 0)
    ty = y + h - h * 0.2
    ax.text(x + w / 2, ty, title, ha="center", va="center", fontsize=fs, fontweight="bold")
    if body:
        ax.text(x + w / 2, y + h * (0.5 if note else 0.42), body, ha="center", va="center", fontsize=bfs, linespacing=1.3)
    if note:
        ax.text(x + w / 2, y + h * 0.13, note, ha="center", va="center", fontsize=nfs, style="italic")


def arrow(ax, x1, y1, x2, y2, style="-|>", ls="-", color=DARK, rad=0.0, lw=1.3, ms=9):
    ax.add_patch(FancyArrowPatch((x1, y1), (x2, y2), arrowstyle=style, mutation_scale=ms, lw=lw, color=color, ls=ls,
                                 connectionstyle=f"arc3,rad={rad}", shrinkA=0, shrinkB=0))


def poly(ax, pts, ls="-", color=DARK, lw=1.3, head=True, ms=9):
    """Orthogonal connector through pts; arrow head on the last segment."""
    for a, b in zip(pts[:-2], pts[1:-1]):
        ax.plot([a[0], b[0]], [a[1], b[1]], color=color, lw=lw, ls=ls, solid_capstyle="butt")
    (x1, y1), (x2, y2) = pts[-2], pts[-1]
    if head:
        arrow(ax, x1, y1, x2, y2, ls=ls, color=color, lw=lw, ms=ms)
    else:
        ax.plot([x1, x2], [y1, y2], color=color, lw=lw, ls=ls)


def label(ax, x, y, text, fs=6.8, italic=True, ha="center", bg=True, color="#222222", bold=False):
    ax.text(x, y, text, ha=ha, va="center", fontsize=fs, style="italic" if italic else "normal", color=color, fontweight="bold" if bold else "normal",
            linespacing=1.25, bbox=dict(fc="white", ec="none", pad=0.8) if bg else None)


def save(fig, name):
    fig.savefig(FIG / name)
    plt.close(fig)
    print("wrote", name)
