#!/usr/bin/env python3
"""Build slides.pdf from deck/ (deck.json order + slides/*.html + deck.css) with headless Chrome.
Usage: python3 build_pdf.py   (run from report/presentation)"""
import json, pathlib, re, subprocess, sys
here = pathlib.Path(__file__).resolve().parent
deck = json.loads((here / "deck/deck.json").read_text())
css = (here / "deck/deck.css").read_text()
fonts = "".join(f'<link rel="stylesheet" href="{f["href"]}">' for f in deck["faces"].values())
body = []
for sid in deck["order"]:
    html = (here / f"deck/slides/{sid}.html").read_text()
    html = re.sub(r"<aside>.*?</aside>", "", html, flags=re.S)
    html = html.replace("../images/", "images/")
    body.append(html)
page = f"""<!doctype html><html><head><meta charset="utf-8">{fonts}<style>
@page {{ size: 1920px 1080px; margin: 0 }}
html,body {{ margin:0; padding:0 }}
{css}
section {{ display:flex; flex-direction:column; box-sizing:border-box; width:1920px; height:1080px; position:relative; overflow:hidden; break-after:page; }}
ol,ul {{ padding-left:56px }}
</style></head><body>{''.join(body)}</body></html>"""
(here / "slides.html").write_text(page)
chrome = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
subprocess.run([chrome, "--headless=new", "--disable-gpu", "--no-pdf-header-footer",
                "--virtual-time-budget=15000", f"--print-to-pdf={here/'slides.pdf'}",
                f"file://{here/'slides.html'}"], check=True, stderr=subprocess.DEVNULL)
print("wrote", here / "slides.pdf")
