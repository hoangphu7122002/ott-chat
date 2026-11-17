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

FIG = Path(__file__).resolve().parent.parent / "figures"
SCRATCH = Path("/tmp/ott-fig-gray")

kit.STYLE["service"] = dict(fill="#e3f2fd", stroke="#1565c0", shape="chamfer", dash="", width=3.0, pattern=None, tag="SERVICE")
kit.STYLE["store"] = dict(fill="#fff8e1", stroke="#8d6e00", shape="cyl", dash="", width=1.8, pattern="p-store", tag="STORE")
kit.STYLE["queue"] = dict(fill="#f3e5f5", stroke="#6a1b9a", shape="round", dash="", width=2.4, pattern="p-queue", tag="QUEUE")
kit.STYLE["client"] = dict(fill="#ffffff", stroke="#37474f", shape="round", dash="9,5", width=2.2, pattern=None, tag="CLIENT")
kit.STYLE["reuse"] = dict(kit.STYLE["reuse"], tag="EXTERNAL")
kit.ARROW["learn"] = dict(kit.ARROW["learn"], prefix="")   # no "loop:" prefix: each figure says what its arrows mean
kit.ARROW["runtime"] = dict(kit.ARROW["runtime"], prefix="")


class OttCanvas(kit.Canvas):
    tag_size = 12.5

    @staticmethod
    def defs():
        d = kit.Canvas.defs()
        extra = ('<pattern id="p-store" width="10" height="7" patternUnits="userSpaceOnUse">'
                 '<line x1="0" y1="3.5" x2="10" y2="3.5" stroke="#6d6d6d" stroke-width="1.1" opacity="0.5"/></pattern>'
                 '<pattern id="p-queue" width="9" height="9" patternUnits="userSpaceOnUse">'
                 '<line x1="4.5" y1="0" x2="4.5" y2="9" stroke="#6d6d6d" stroke-width="1.3" opacity="0.5"/></pattern>')
        return d.replace("</defs>", extra + "</defs>")

    def num(self, x, y, n, r=15):
        """A numbered callout (white disc, black ring): ties a drawn place to a numbered paragraph or row."""
        self.out.append(f'<circle cx="{x}" cy="{y}" r="{r}" fill="#ffffff" stroke="#000000" stroke-width="2.4"/>')
        self.text(x, y + 6, str(n), 17, "bold", color="#000000")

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
                    r = subprocess.run([kit.CHROME, "--headless=new", "--disable-gpu", "--hide-scrollbars", "--no-first-run",
                                        f"--user-data-dir={tmp}/profile{attempt}", "--force-device-scale-factor=2",
                                        f"--window-size={self.W},{self.H}", f"--screenshot={out}", f"file://{html}"],
                                       stderr=subprocess.DEVNULL)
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
