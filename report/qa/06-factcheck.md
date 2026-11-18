# Chapter 6 fact-check (SOLID and clean architecture in the code)

Code commit measured: a4a6b6d. Kinds: M measured by a script; D documented, not re-checked; J our judgement.
Re-run: `python3 report/scripts/ch07_imports.py; OTT_TS=<repo>/node_modules/typescript node report/scripts/ch07_ast.mjs;
python3 report/scripts/ch06_metrics.py; bash report/scripts/ch06_ocp_evidence.sh.txt; OTT_DEPCRUISE_ROOT=<checkout with node_modules> python3 report/scripts/ch07_crosscheck.py;
python3 report/scripts/ch06_figs.py` (ch07_ast.mjs needs the typescript package; figures need Google Chrome).

| Claim | Kind | Source |
|---|---|---|
| No production class among 325 files of kernel, platform, services; 52 `implements` clauses in tests | M | report/data/ch07-ast-summary.json; `grep -rn implements services/*/tests` |
| Layer definitions (domain, application, adapters, entrypoints) and ADR-001 "Screaming + Clean + Layered", closed layers | D | docs/ADR/ADR-001-codebase-architecture.md; docs/2026-11-15/README.md s.4 |
| sendMessage signature excerpt; uses 7 ports + clock; no AWS/pg/HTTP import | M | services/chat/internal/application/send-message.ts; ch07-layer-matrix.csv (application imports no adapters or platform) |
| Handler flow (authenticate, parse, sendMessage, toMessageDto) | M | services/chat/internal/adapters/inbound/http/handlers.ts lines 178-206 |
| `const policy = { check: findTier1Term }` wiring; createHandler excerpt | M | services/chat/internal/entrypoints/http/lambda.ts |
| Seven numbered rules + no-circular + no-orphans in dependency-cruiser config; rule 2 excerpt | M | .dependency-cruiser.cjs |
| verify-arch-rules.sh exists because rules failed silently twice (header text); we did not run it | M | scripts/verify-arch-rules.sh header |
| dependency-cruiser: 653 internal modules, 2,108 internal edges, 0 errors, 0 warnings | M | report/data/ch07-crosscheck.txt (run on main checkout, same commit) |
| ott_graph.py: 647 files, 2,107 of the 2,108 edges; the one missing is clients/web/src/modules/chat/media/upload.test.ts | M | ch07-crosscheck.txt |
| Layer matrix numbers (115, 78, 63 = 12+51, 20, 44, 1 ...); forbidden cells all 0 | M | report/data/ch07-layer-matrix.csv; ch07-rules.txt (all rule counts 0) |
| chat/adapters/translate is one file outside the rule-3 groups, imported from 5 files | M | ch07-components.csv (chat/adapters-translate: 1 file, Ca 5) |
| Use cases per file; median 43 lines over 71 files; largest send-message 205, execute-text 128, execute-moderation 120 | M | report/data/ch06-summary.txt, ch06-usecases.csv |
| ports.ts of chat: 699 lines, 30 interfaces | M | `wc -l`; ch07-interfaces.csv |
| Audit names chat as first place to look for a split | D | docs/reference/architecture-audit-2026-10.md s.2 |
| translate/summarise routes belong to chat (D-143); gateway owns spend and consent, not content (D-142) | D | docs/decisions.md sections 32, 33 |
| Consumer commits ce3dacd, a368998, 51b3fba, ad7dd02 (2026-09-26) touch only their own service + lockfile + tsconfig (+1 glossary / supabase file) | M | report/data/ch06-ocp-google.txt (second part) |
| Terraform comment "Adding a fourth consumer is a new key in `consumers`; chat does not change" | M | terraform/live/dev/event-bus.tf lines 5-6 |
| createProviderAdapters excerpt | M | services/ai/internal/entrypoints/http/lambda.ts |
| Google commit a35e073 (2026-11-15): 5 new google adapter files, 6 modified use-case files (+37, -24), 6 modified + 2 added domain files, 4 modified other adapters, 1 contract, 1 entrypoint | M | report/data/ch06-ocp-google.txt |
| Notification has no channel interface (D-20 plan not on main); push is a non-goal | M + D | `grep -ri channel services/notification/internal` (no hits); docs/2026-11-15/README.md non-goals |
| Fake send returns headSeq+1 per conversation; real seq is a table-wide identity | M | services/chat/tests/unit/fakes.ts (send); chat baseline migration (seq identity) |
| Port send has 6 parameters; adapter and fake 7; local MessageRepositoryWithMedia | M | ports.ts line ~203; message-repository.ts line 90; send-message.ts line 45 |
| 71 interfaces in ports.ts files, 43 with a method, 28 records; 22 one-method, 34 at most three; widest StatisticsReader 8, ConversationRepository 8, MessageRepository 7 | M | report/data/ch07-interfaces.csv (method_members) |
| 64 use-case files import ports: 24 import one, 36 two or three, 4 four or more; mean 2.02; max 7 | M | report/data/ch06-summary.txt |
| dev-server serves identity, chat, analytics, ai from one Express process, 734 lines, no AWS | M + D | tools/dev-server/main.ts header; ADR-004 |
| AiTextPort implemented by createAiHttpClient | M | services/chat/internal/adapters/outbound/ai/ai-http-client.ts |
| Audit table: no npm import in domain/application; application imports node:crypto only (2 files); drizzle 41 outbound files, zod 16 inbound files | M | report/data/ch07-external.csv, ch07-builtin.csv |
| 142 unit and 44 integration test files | M | report/data/ch06-test-files.txt |
| 124 client imports of contract files, none of internal/ | M | ch07-service-matrix.csv; ch07-rules.txt rule 4b = 0 |
| 10 trigger functions, 9 triggers in chat and identity migrations | M | `grep -ci '^create function|^create trigger' services/*/db/migrations/*.sql` |
| handle_new_user trigger on auth.users (D-36) | D | docs/decisions.md D-36; identity baseline migration |
| Cost paragraph: 71 interfaces, 33 contract files; ADR-001 boilerplate trade-off | M + D | ch07-summary.json; docs/2026-11-15/README.md s.4 |
| AGENTS rule 14 still says contract/ is empty | M | AGENTS.md rule 14 |

## Judgement calls (J)

- OCP verdict "partial pass" for the AI provider; LSP "holds by convention"; ISP "mostly holds".
- Reading of the fake vs adapter seq difference as a drift risk, not a bug.

## Open points

- Sinkhole question: no count of use cases that only forward a call (\todo in the text).
- verify-arch-rules.sh was not run for this chapter.

## Refresh 2026-11-18 (main 7512db1)
- Numbers (647 files, 2,105 imports, 71 interfaces, test-file counts) are from the earlier tree (a4a6b6d) and were NOT rerun; the chapter now says so. Eighth service (media) not in the counts.
- `sendMessage` ports: now 8 + clock (`limiter?: RateLimiter` added, D-148; verbatim excerpt updated). `services/chat/internal/application/send-message.ts` l.110-135.
- Widened `MessageRepositoryWithMedia.send` now has 10 params (attachment, replyToId, forwardedFromId, mentions) against the port's 6 (`ports.ts` l.240-247). Chapter sentence updated (our reading, extends the earlier drift finding).
- Notification still has no channel interface (in-app rows only; gained the D-147 deletion step).
