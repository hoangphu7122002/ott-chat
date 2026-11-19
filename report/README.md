# Report (LaTeX), ott-chat

Software Architecture (MH_CO5185). Same workflow as Triton (`~/Triton/report`).

## Build
    make -C report pdf       # report/build/main.pdf
    make -C report overleaf  # zip, XeLaTeX
`main.tex` is the course report: seven chapters in `chapters/N-name.tex` (about 40 pages), figures `figures/fig-bN-*.png` drawn by `scripts/brief_chN_figs.py` (`CHROME=/usr/bin/google-chrome python3 ...` on Linux).
`main-long.tex` is the earlier thirteen-chapter version in `chapters-long/`, kept for reference; build it by hand with `cd report && latexmk -xelatex -outdir=build main-long.tex`.
Macros in `common/macros.tex`: `\fig`, `\todofig`, `\todo`, `\file`.

## Rules
- English, ASCII source. Follow `STYLE.md`.
- No number without a source (repo path, D-number, test count, result file). Cite `docs/decisions.md` as D-nnn.
- Describe only what is on `main` (check `git log origin/main`). Not-yet-merged work goes in future work.
- Define each concept once, before use; later chapters point back.
- Figures: `figures/fig-chNN-name.png`, introduced in text. Diagrams readable without colour.
- No logo/brand of any company except the HCMUT logo, and service icons in architecture diagrams (AWS Architecture Icons and a few third-party marks in `scripts/icons-arch/`, drawn by `scripts/arch_icons.py`). No secrets, no `.env`, no personal email.
- Each chapter ends with a fact-check file `qa/NN-factcheck.md` (claim -> source).
- Do not edit code outside `report/`.

## Figure style (the real servant-thesis style; supersedes the earlier note)
Hand-placed diagrams drawn with `scripts/servant_kit/kit.py` (Canvas -> SVG -> PNG via Chrome, 2x). See `gen_rep_tc_labels.py`, `gen_rep_dp_layers.py` for usage; reference images in `~/Desktop/workflow-agent-board/servant-thesis/diagrams/png/report/` (rep-router-built.png, rep-test-review-gate.png).
Rules: title "N . Name" plus italic subtitle; every box kind differs by outline shape + border style + fill pattern + text tag (RULE / AI / CONFIG / EXTERNAL / HUMAN; add ott-chat kinds such as SERVICE, QUEUE, STORE, CLIENT, but each pair must differ in at least two non-colour channels); every arrow kind differs by line style + head shape; a legend "What a box is" / "What an arrow means" in each figure; a one-line "Take-away:" at the bottom; readable in grayscale (kit can write a grayscale copy: check it). Generators live in `scripts/chNN_*.py`, output `figures/fig-chNN-name.png`.
Text style: also run the checklist in `STYLE-human-voice.md` (AI-writing tells) on every chapter.
