# Report (LaTeX), ott-chat

Software Architecture (MH_CO5185). Same workflow as Triton (`~/Triton/report`).

## Build
    make -C report pdf       # report/build/main.pdf
    make -C report overleaf  # zip, XeLaTeX
Chapters: `chapters/NN-name.tex` (sections, article class). Macros in `common/macros.tex`: `\fig`, `\todofig`, `\todo`, `\file`.

## Rules
- English, ASCII source. Follow `STYLE.md`.
- No number without a source (repo path, D-number, test count, result file). Cite `docs/decisions.md` as D-nnn.
- Describe only what is on `main` (check `git log origin/main`). Not-yet-merged work goes in future work.
- Define each concept once, before use; later chapters point back.
- Figures: `figures/fig-chNN-name.png`, introduced in text. Diagrams readable without colour.
- No logo/brand of any company except the HCMUT logo. No secrets, no `.env`, no personal email.
- Each chapter ends with a fact-check file `qa/NN-factcheck.md` (claim -> source).
- Do not edit code outside `report/`.
