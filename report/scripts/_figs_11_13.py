"""Shared helpers for chapters 11 to 13 figures (Triton / servant-thesis look).

Run the chapter scripts with the Triton venv, which has matplotlib:
    ~/Triton/.venv/bin/python report/scripts/ch11_figs.py
Figures are written to report/figures/. Boxes and arrows follow scripts/triton_style_example.py.
"""
from __future__ import annotations

from pathlib import Path

import matplotlib

matplotlib.use("Agg")
import matplotlib.pyplot as plt  # noqa: E402
from matplotlib.patches import FancyArrowPatch, FancyBboxPatch  # noqa: E402

FIG = Path(__file__).resolve().parent.parent / "figures"

plt.rcParams.update(
    {
        "font.family": "DejaVu Sans",
        "figure.facecolor": "white",
        "axes.facecolor": "white",
        "savefig.facecolor": "white",
        "font.size": 9,
        "savefig.dpi": 220,
        "savefig.bbox": "tight",
        "savefig.pad_inches": 0.04,
    }
)

GREY, GREEN, CREAM, WHITE = "#F2F2F2", "#E2F0D9", "#FFF6E0", "#FFFFFF"
INK = "#333333"
NOTE = "#666666"


def canvas(w=6.8, h=4.0, xmax=100, ymax=60):
    fig, ax = plt.subplots(figsize=(w, h))
    ax.set_xlim(0, xmax)
    ax.set_ylim(0, ymax)
    ax.axis("off")
    return fig, ax


def box(ax, x, y, w, h, text="", fc=GREY, ec=INK, fs=7.4, bold=False, ls="-", italic=False, lw=1.3):
    ax.add_patch(FancyBboxPatch((x, y), w, h, boxstyle="round,pad=0.25,rounding_size=0.8", fc=fc, ec=ec, lw=lw, ls=ls))
    if text:
        ax.text(x + w / 2, y + h / 2, text, ha="center", va="center", fontsize=fs,
                fontweight="bold" if bold else "normal", style="italic" if italic else "normal", linespacing=1.25)


def arrow(ax, x1, y1, x2, y2, style="-|>", ls="-", color=INK, rad=0.0, lw=1.2):
    ax.add_patch(FancyArrowPatch((x1, y1), (x2, y2), arrowstyle=style, mutation_scale=9, lw=lw, color=color, ls=ls,
                                 connectionstyle=f"arc3,rad={rad}"))


def note(ax, x, y, text, fs=6.8, ha="center", color=NOTE, **kw):
    ax.text(x, y, text, ha=ha, va="center", fontsize=fs, style="italic", color=color, linespacing=1.25, **kw)


def label(ax, x, y, text, fs=7.2, ha="center", bold=False, **kw):
    ax.text(x, y, text, ha=ha, va="center", fontsize=fs, fontweight="bold" if bold else "normal", linespacing=1.25, **kw)


def save(fig, name):
    fig.savefig(FIG / name)
    plt.close(fig)
    print("wrote", name)
