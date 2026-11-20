"""Create a deck slide: eyebrow, title, full-width AWS-style figure, optional 3-cell text strip, RESULT strip, aside."""
import pathlib, html
DECK = pathlib.Path(__file__).resolve().parent.parent / "presentation" / "deck" / "slides"
COLS = ["c-pur", "c-red", "c-ora"]

def strip_html(width, cells):
    out = ""
    for i, (lab, txt) in enumerate(cells):
        out += (f'<div style="flex: 1; min-width: 0"><span class="lab {COLS[i % 3]}" style="font-size: 19px">{lab}</span>'
                f'<span style="display: block; font-size: 21px; line-height: 1.28; color: #272d3d; margin-top: 2px">{txt}</span></div>\n      ')
    return (f'<div style="display: flex; gap: 30px; width: {width}px; margin: 10px auto 0">\n      {out}</div>')

def make(sid, eyebrow, title, img, alt, take, aside, width=1720, cells=(), body_html=None):
    fig = body_html if body_html is not None else f'''<div style="margin-top: 12px; display: flex; justify-content: center">
    <img
      src="../images/{img}"
      alt="{alt}"
      style="width: {width}px; height: auto; border: 1.5px solid var(--line); border-radius: 8px"
    />
  </div>'''
    strip = strip_html(width, cells) if cells else ""
    s = f'''<section id="{sid}" style="padding: 40px 100px 0">
  <p class="eyebrow" style="font-size: 20px">{eyebrow}</p>
  <h2 style="font-size: 44px; margin-top: 4px">{title}</h2>
  {fig}
  {strip}
  <div class="take">
    <span class="lbl">RESULT</span
    ><span class="txt">{take}</span>
  </div>
  <p class="pg"></p>
  <aside>
    {aside}
  </aside>
</section>
'''
    (DECK / f"{sid}.html").write_text(s)
    print("wrote", sid)
