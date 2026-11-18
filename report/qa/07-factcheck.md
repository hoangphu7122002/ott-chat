# Chapter 7 fact-check (cohesion, coupling, connascence, measured)

Code commit measured: a4a6b6d. Everything numeric in the chapter is produced by the scripts below; nothing is typed in by hand except labels.
Pipeline (from the repository root of the worktree; Python 3 standard library only, plus Node with the `typescript` package for step 2):

1. `python3 report/scripts/ch07_imports.py`  -> ch07-components.csv, ch07-layer-matrix.csv, ch07-service-matrix.csv, ch07-services.csv, ch07-external.csv, ch07-builtin.csv, ch07-rules.txt, ch07-summary.json
2. `OTT_TS=/path/to/node_modules/typescript node report/scripts/ch07_ast.mjs` -> ch07-lcom.csv, ch07-params.csv, ch07-interfaces.csv, ch07-ast-summary.json
3. `python3 report/scripts/ch07_connascence.py` -> ch07-connascence.csv, ch07-connascence.txt
4. `OTT_DEPCRUISE_ROOT=/path/to/checkout/with/node_modules python3 report/scripts/ch07_crosscheck.py` -> ch07-crosscheck.txt, ch07-depcruise-folders.csv
5. `python3 report/scripts/ch04_change_locality.py` (churn lines) and `python3 report/scripts/ch07_figs.py` (figures; needs Chrome)

Kinds: M measured; D documented; J our judgement.

| Claim | Kind | Source |
|---|---|---|
| Graph has 647 files (kernel 5, platform 20, services 300, web 260, admin 61, keepalive 1), 2,105 internal imports, 677 type-only (32 %), 29 external packages, 48 components | M | ch07-summary.json |
| 2 imports to css/config dropped | M | ch07-summary.json non_source_edges_dropped |
| Agreement with dependency-cruiser: 2,107 of 2,108 edges; 653 modules; 0 errors, 0 warnings | M | ch07-crosscheck.txt |
| No forbidden import (rules 1-6, 4b), no component-level cycle | M | ch07-rules.txt |
| Table 7.1 key components (Ca, Ce, I, A, D, H) | M | ch07-components.csv |
| Instability order domain <= application <= adapters <= entrypoints in all 7 services; entrypoints I = 1.00 | M | ch07-instability-check.txt |
| Per-layer depcruise I equals the October audit for six services; ai 0 / 66 / 90 / 100 | M + D | ch07-depcruise-folders.csv (services/<svc>/internal/<layer> instability); docs/reference/architecture-audit-2026-10.md s.2 |
| Kernel Ca 216 now vs 183 in the audit; platform I 0.16 vs 0.18 | M + D | ch07-depcruise-folders.csv; audit s.2 |
| chat/application Ce 118 by import vs 26 by distinct file (I 0.69 vs 0.44); chat adapters Ce 208 vs audit 198 | M | ch07-depcruise-folders.csv; ch07-components.csv |
| 45 components in the A/I plane, 26 within D 0.3; five farthest listed | M | ch07-main-sequence.csv |
| Chat layer churn: domain 20, application 48, inbound 55, outbound 48 commits; kernel 3 | M | ch04-change-locality.txt |
| Service coupling: 31 service-to-service imports (27 type-only), 124 client imports (112 type-only); Table 7.2 | M | ch07-connascence.txt item A; ch07-services.csv |
| Four runtime cross-service imports (chat->ai contract, chat->moderation policy, identity->chat avatar x2) | M | ch07-connascence.txt item A |
| chat <-> identity contract cycle | M | ch07-connascence.txt item I; chat/application/ports.ts imports identity events; identity avatar files import @chat/contract/api/avatar |
| Fan-in to chat contract: analytics 5, identity 3, notification 3, realtime 13, admin 3, web 97 | M | ch07-service-matrix.csv |
| LCOM4: 102 files scored; 70/17/8/2/3/1/1 for 1/2/3/4/5/8/10; per-layer shares | M | ch07-lcom.csv |
| Worst files: chat and identity translate/request.ts (10, 8), kernel result.ts 5, chat/domain/ai-text.ts 5, identity dto.ts 5 | M | ch07-lcom.csv |
| Mean H per layer (0.62, 1.30, 1.57, 1.13, 0.86) | M | ch07-components.csv (components with 2 or more files) |
| Email rule: three identical bodies of 766 characters | M | ch07-connascence.txt item C |
| Event-type string literals: 11 files in 4 services; MessageSent in 7 | M | ch07-connascence.txt item B |
| x-ott-service-token literal in moderation retraction-client; SERVICE_TOKEN_HEADER constant in platform and chat ai client | M | ch07-connascence.txt item D |
| 782 function-like nodes; 23 with 5 or more parameters, 8 with 6 or more; send has 7 (4 strings), appearing 3 times | M | ch07-params.csv, ch07-connascence.txt item F |
| AVATAR_MAX_BYTES in 8 files | M | ch07-connascence.txt item G |
| Web client sorts by seq (browse.ts, ai.ts) | M | `grep -rn "sort(" clients/web/src \| grep seq` |
| Predictions table | D | docs/course/MAPPING.md s.6 vs measurements |
| Audit finding 8 (email rule x3) | D | audit s.3 item 8 |
| Method references: Chidamber and Kemerer 1994 (LCOM); Hitz and Montazeri 1995 (LCOM4 attribution in tools); Page-Jones 1995 (connascence); Richards and Ford (forms, strength/locality/degree) | verified bibliographic data by web search 2026-11-18 | see report/common/references.bib |

## Judgement calls (J)

- File as unit of module; abstractness proxy (interfaces and type aliases count as abstract); reading the domain's D as a proxy artefact, not a zone of pain.
- Form, strength and locality of every connascence instance; timing of the copies (one minute) is the relay schedule, not measured.
- No numeric thresholds are applied: no source we could verify gives one for this kind of code base.

## Limits to keep in view

- Regular-expression import parse (agrees with dependency-cruiser on all but one edge); regular-expression export counts for A.
- LCOM4 ignores type-only sharing, so independent mappers score badly.
- Counts are at one commit; the October audit is the only earlier snapshot.

## Open points

- None of the numbers was compared with an external benchmark.
- Not tested: whether every consumer narrows the event type on the discriminated union.

## Refresh 2026-11-18 (main 7512db1)
- Rerun judged not cheap: it changes most tables and figures of ch06/ch07. All metrics stay at a4a6b6d; one note added at the chapter start (before the media service, deletion saga, rate limiting, reply/forward/edit/mentions, backups, calls). Scripts unchanged and rerunnable (`report/scripts/ch07_*`).
- The statement that the dependency-cruiser rules keep passing on the new code rests on the pull-request gate (ch09), not on a rerun here.
