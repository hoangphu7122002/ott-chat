# Fact-check, chapter 9 (delivery and infrastructure)

Read from main at 54bb684 (2026-11-18) and from GitHub with `gh` (read only). Figures: `report/scripts/ch09_figs.py`; data `report/scripts/data/ch09-weekly.csv` from `report/scripts/ch09_extract.py`.

| Claim | Source |
|---|---|
| Terraform: 61 .tf files, 4,015 lines, 108 resource blocks; bootstrap 8 files/11 resources, config 7/0, modules 32/78, live 19 resources in 14 files, 12 module blocks | `find terraform -name '*.tf' -not -path '*/.terraform/*'`, `grep -h '^resource "'`, `grep -h '^module "'` |
| 8 modules (service, http-api, frontend, media, websocket-api, event-bus, scheduled-function, keepalive) | `ls terraform/modules` |
| Bootstrap applied by hand once in two steps; state bucket versioned, AES256, prevent_destroy, `use_lockfile`, no DynamoDB | `terraform/bootstrap/README.md`, `state.tf`, `terraform/live/dev/backend.tf` |
| config has no resources (rule) | `terraform/README.md` |
| Lambdas declared as a `for_each` map; consumers a map; Neon provider pinned exactly | `terraform/live/dev/services.tf`, `event-bus.tf`, `versions.tf` (`= 0.18.0`) |
| Terraform owns infrastructure, deploy script owns code (`ignore_changes` on filename) | D-70; `terraform/README.md` last section |
| OIDC role `ott-github-ci`: aud `sts.amazonaws.com`, two subject spellings, immutable subject; policy: lambda update/publish/alias on `ott-*`, S3 on web and admin buckets, CloudFront invalidation, SSM read `/ott-chat/*`, state bucket; no create or delete actions | `terraform/bootstrap/oidc.tf` |
| No GitHub secrets, variables AWS_REGION, AWS_ROLE_ARN, DEV_ENVIRONMENT owned by bootstrap | `.github/workflows/README.md`, `terraform/bootstrap/github.tf` |
| Actions pinned by commit hash; Dependabot bumps; 32 of 107 PRs from dependabot branches | workflow files; `gh pr list --state all` (headRefName) |
| D-141: dev only; prod workflows removed 2026-10-30; IAM prod fence stays | D-141; commit "chore: drop prod" 2026-10-30 |
| 13 functions: 4 HTTP, 1 WS, 5 SQS, 3 scheduled; 12 matrix legs plus keepalive | `docs/2026-11-15/03-allocation-views.md`; `.github/workflows/deploy-dev.yml` matrix; `scripts/deploy-keepalive.sh` |
| Pull-request jobs: changes, gate (supabase start, db-reset, localstack, lint, verify-arch, unit, integration), supply-chain (guard-files, audit:prod, gitleaks 8.30.1 checksum), terraform plan only | `.github/workflows/pull-request.yml` |
| Deploy to Dev: concurrency, paths-filter, migrate first, 12 legs, web, admin, smoke (200 and 401) | `.github/workflows/deploy-dev.yml` |
| `check-deploy-matrix.sh` fails lint on a missing leg; added after chat:sqs missing (ticket #34, 2026-11-16) | `scripts/check-deploy-matrix.sh`; commits 55f9944, 364d710; comment in deploy-dev.yml |
| deploy-service.sh: version, alias, smoke, 10-min Errors watch, rollback, manual undo line, no-op when versions equal | `scripts/deploy-service.sh` |
| chat-ws own alias, independent rollback | D-114 |
| CI smoke skipped (`--no-smoke`); alarm watch skipped ("no alarm named ... watch skipped") in two runs | `gh run view 43841143481 --log` (chat ws, 2026-11-16) and `gh run view 44044557018 --log` (ai http, 2026-11-17) |
| CI role has no CloudWatch action | `terraform/bootstrap/oidc.tf` (policy list) |
| Migrations: 10 files over 6 owners; naming regex; ledger `public.service_migrations`; one transaction per file; baseline recorded not run; Neon direct URL, Supabase session port; forward-only | `scripts/service-migrate.sh`; `ls services/*/db/migrations platform/db/migrations`; D-93 |
| DB rebuilt from zero in the PR gate (D-64); `make neon-schema-diff` | `.github/workflows/pull-request.yml`; `Makefile` |
| requirements.md versions 0.1, 1.0, 1.1, 1.2 | change log, `docs/requirements.md` section 10 |
| 64 of 555 commits cite an FR id (regex `\bFR-[0-9]`); 388 carry Co-Authored-By | `git log --format=%s`, `git log --format=%b` |
| 555 commits; weekly counts 214, 187, 0, 0, 65, 43, 5, 23, 18 | `git log --format=%ad --date=short`; `data/ch09-weekly.csv` |
| 107 PRs: 73 merged, 8 closed, 26 open; merged per week 57, 1, 0, 0, 0, 1, 1, 5, 8 | `gh pr list --state all --limit 1000` |
| Tags v1.0.0 to v8.0.0 on 2026-09-25 to 27 | `git tag -l --format='%(refname:short) %(creatordate:short)'` |
| Actions: 624 runs; 421 never started (21 Sep to 20 Oct); Check Pull Request 92 (41 success, 49 failure, 2 cancelled); Deploy to Dev 26 (19 success, 7 failure); first started run 2026-10-27; medians 447 s and 66 s | `gh run list --limit 3000 --json ...`; `data/ch09-weekly.csv` |
| Six fix(ci) commits 27 to 30 October | `git log --grep='^fix(ci)'` (14ad69c, 501963f, f33dc28, fcb4dd6, 2b09cf3, cacc265) |
| 7 ADRs, decision log 1,599 lines, 3 architecture views, 14 release plans | `ls docs/ADR`, `wc -l docs/decisions.md`, `ls docs/2026-11-15`, `ls docs/plan` |
| .agent boards: 80 ticket files, statuses 40 verified, 31 merged, 2 not-a-defect, 3 open, 1 ready-for-merge, 1 fixed, 1 deferred, 1 cannot-test-locally | `.agent/*/*.md` headers (README and RESUME excluded); the directory is untracked on main |

## Open points and discrepancies
- `.agent/` is untracked (`git status` shows `?? .agent/`). The chapter cites it as working notes and carries a `\todo` to commit it or attach it.
- `.github/workflows/README.md` and `docs/2026-11-15/03-allocation-views.md` still say the workflows are dormant for billing. The run history contradicts that from 2026-10-27. The cause of the change is not recorded; the chapter says so.
- Hand deploys of weeks 1 to 4 cannot be shown from Actions; `\todo` for a count of Lambda versions per function and week (needs an AWS profile).
- The failure of Deploy to Dev on 2026-11-12 (PR #179) was not read.
- Whether the missing alarm watch in CI comes from a missing alarm or from the role policy was not isolated.
- ADR-003 describes two environments and prod on tag; the chapter reports D-141 and what main does.
- `docs/ops/aws-account.md` lists names of another company's credentials; nothing from it is used.

## Refresh 2026-11-18 (main 7512db1)
- Lambda total 16 = 4 HTTP + 1 ws + 7 SQS + 4 scheduled (2 relays, keepalive, backup) (refresh-facts s.1). Deploy matrix 14 legs (`.github/workflows/deploy-dev.yml` l.148-194: identity 3, media 1, chat 4, notification 1, analytics 2, moderation 1, realtime 1, ai 1); keepalive and backup shipped by `scripts/deploy-keepalive.sh`, `deploy-backup.sh`, not in the workflow (grep).
- Terraform recount with a regex on `^resource "` over `terraform/**/*.tf`: 68 files, 4,859 lines, 114 resources; bootstrap 6/8, config 9/0, modules 36/87 (9 modules incl. backup), live/dev 17/19, 14 module calls. The earlier row bootstrap 8/11 (and sum 105 vs 108) did not reproduce; flagged in the chapter.
- Migrations: 17 (platform 1, identity 4, notification 1, ai 1, chat 7, analytics 3) via `ls`.
- Backups (D-151): `terraform/live/dev/backup.tf`, `terraform/modules/backup`, `tools/backup`, `docs/ops/backup-restore.md`, refresh-facts s.3. "Not applied" per D-151; account not checked.
- GitHub counts re-run 2026-11-18 evening (`git log`, `gh pr list`, `gh run list`): 675 commits; 122 PRs (90 merged, 10 closed, 22 open); 111 Check Pull Request runs (59 ok, 50 failed, 2 cancelled), 43 Deploy to Dev (36 ok, 7 failed); medians 455 s and 66.5 s (updatedAt - startedAt); 92 commit subjects cite FR-n; 462 commits with a Co-Authored-By trailer (any), 8 of them naming a human. Weekly csv regenerated by `ch09_extract.py` (week of 16 Nov: 136 commits, 25 merged, 25 deploys ok).
- AGENTS.md l.119-120 still says Actions unavailable and `ci.yml` dormant; no `ci.yml` exists; both workflows' latest runs succeeded. Kept as a documented discrepancy.
- Unit run 3,141 in 341 of 343 files (refresh-facts s.6); integration/browser counts left to ch10.
- `.agent/` boards remain untracked in the main checkout (not in this worktree).
