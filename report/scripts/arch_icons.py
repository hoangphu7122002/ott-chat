"""Architecture-diagram helpers: service icons with labels, AWS-style groups.

Icons in icons-arch/ come from the AWS Architecture Icons set (and three third-party marks), as packaged by the
`diagrams` project (pypi: diagrams 0.24.4). AWS allows its architecture icons in architecture diagrams.
They are embedded as data URIs so the SVG renders the same anywhere.
"""
import base64
from pathlib import Path

from kit import text_w, INK

ICONS = Path(__file__).resolve().parent / "icons-arch"
_cache = {}


def _uri(name):
    if name not in _cache:
        _cache[name] = "data:image/png;base64," + base64.b64encode((ICONS / f"{name}.png").read_bytes()).decode()
    return _cache[name]


def node(c, x, y, icon, title, sub=(), size=54, title_size=14, sub_size=12.5):
    """An icon centred at (x, y) with its title and up to two sub-lines below it."""
    c.out.append(f'<image href="{_uri(icon)}" x="{x - size / 2}" y="{y - size / 2}" width="{size}" height="{size}"/>')
    ty = y + size / 2 + 17
    c.text(x, ty, title, title_size, "bold", halo="#ffffff")
    for i, s in enumerate(sub):
        c.text(x, ty + 16 * (i + 1), s, sub_size, color="#455a64", halo="#ffffff")


def group(c, x0, y0, x1, y1, label, stroke="#232f3e", dash="", icon=None, label_color=None, fill="none"):
    """An AWS-style group: a rectangle with its label at the top-left corner (optionally after an icon)."""
    c.out.append(f'<rect x="{x0}" y="{y0}" width="{x1 - x0}" height="{y1 - y0}" fill="{fill}" stroke="{stroke}" '
                 f'stroke-width="1.8" stroke-dasharray="{dash}"/>')
    lx = x0 + 10
    if icon:
        c.out.append(f'<image href="{_uri(icon)}" x="{x0}" y="{y0}" width="30" height="30"/>')
        lx = x0 + 38
    c.text(lx, y0 + 20, label, 14, "bold", "start", label_color or stroke)


def label_at(c, x, y, s, size=12.5, italic=True, anchor="middle"):
    """A small label on a white plate, for an arrow."""
    w = text_w(s, size) + 10
    x0 = x - w / 2 if anchor == "middle" else x - 5
    c.out.append(f'<rect x="{x0}" y="{y - 13}" width="{w}" height="18" fill="#ffffff"/>')
    c.text(x, y, s, size, "normal", anchor, "#37474f", "italic" if italic else "normal")
