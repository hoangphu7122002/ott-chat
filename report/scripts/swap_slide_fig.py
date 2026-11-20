"""Replace the body of a deck slide with a full-width AWS-style figure, keeping eyebrow, title, take strip, pg and aside.
Usage: swap_slide_fig.py <slide-file> <image> <alt> [--width N] [--strip "LABEL|text" x3] [--eyebrow TEXT]"""
import re, sys, pathlib, argparse
ap = argparse.ArgumentParser()
ap.add_argument("slide"); ap.add_argument("img"); ap.add_argument("alt")
ap.add_argument("--width", type=int, default=1720)
ap.add_argument("--strip", action="append", default=[])
ap.add_argument("--eyebrow")
a = ap.parse_args()
p = pathlib.Path(a.slide)
h = p.read_text()
sid = re.search(r'<section id="([^"]+)"', h).group(1)
eye = a.eyebrow or re.search(r'<p class="eyebrow"[^>]*>(.*?)</p>', h, re.S).group(1)
h2 = re.search(r'<h2[^>]*>(.*?)</h2>', h, re.S).group(1)
take = re.search(r'(<div class="take">.*?</div>)\s*<p class="pg">', h, re.S).group(1)
aside = re.search(r'(<aside>.*?</aside>)', h, re.S).group(1)
cols = ["c-pur", "c-red", "c-ora"]
strip = ""
if a.strip:
    cells = ""
    for i, s in enumerate(a.strip):
        lab, txt = s.split("|", 1)
        cells += f'''<div style="flex: 1; min-width: 0"><span class="lab {cols[i % 3]}" style="font-size: 19px">{lab}</span
        ><span style="display: block; font-size: 21px; line-height: 1.28; color: #272d3d; margin-top: 2px">{txt}</span></div>
      '''
    strip = f'''<div style="display: flex; gap: 30px; width: {a.width}px; margin: 10px auto 0">
      {cells}</div>'''
out = f'''<section id="{sid}" style="padding: 40px 100px 0">
  <p class="eyebrow" style="font-size: 20px">{eye}</p>
  <h2 style="font-size: 44px; margin-top: 4px">{h2}</h2>
  <div style="margin-top: 12px; display: flex; justify-content: center">
    <img
      src="../images/{a.img}"
      alt="{a.alt}"
      style="width: {a.width}px; height: auto; border: 1.5px solid var(--line); border-radius: 8px"
    />
  </div>
  {strip}
  {take}
  <p class="pg"></p>
  {aside}
</section>
'''
p.write_text(out)
print("swapped", sid)
