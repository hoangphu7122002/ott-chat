# Fact-check: chapter 11 (security and cost)

Checked 2026-11-18 against `main` of /Users/hoangphu/Downloads/ott-chat (read only). Paths are relative to that repo.

| Claim in the chapter | Source | Result |
|---|---|---|
| Seven layers D-43; layers 1 to 6 built, layer 7 not (D-100) | docs/decisions.md D-43, D-100; AGENTS.md rule 17 | ok |
| NFR-9 text says one Postgres role per schema | docs/requirements.md line 241 | ok; D-100 contradicts it, requirement not amended |
| Origin-verify header was generated and passed but unread for a time | platform/src/http/origin.ts header comment; D-99 | ok |
| Header value visible to anyone who reads distribution config; rotation changes two places | docs/decisions.md D-99 | ok |
| JWT verified in the handler kit, no API Gateway authorizer | platform/src/jwt.ts; grep "authorizer" in terraform: no hit | ok |
| Algorithm taken from token header to pick key; HS256 path stays reachable | platform/src/jwt.ts lines 14-60 | ok |
| Locked user's token valid until expiry, at most one hour | D-126 | ok |
| Admin gate: valid token or 401, live row in identity.admins or 403; list edited by hand | D-125 | ok |
| IsAdmin and blockedBetween read copies; revoked admin keeps routes up to about one minute | docs/reference/architecture-audit-2026-10.md finding 9; D-129 | ok; rule 12 not amended (AGENTS.md rule 12 unchanged) |
| WebSocket token in query string | services/chat/internal/entrypoints/ws/main.ts lines 19-21, 63 | ok |
| QA saw token printed in console | ott-chat-qa-report-2026-11-17.html, BUG-1 side note | ok |
| Service token X-Ott-Service-Token, separate from origin header | D-115; terraform/live/dev/ssm.tf | ok |
| CORS allow-list, no credentials | D-127 | ok |
| Upload 5 min, viewing 1 to 2 h; presigned POST limits; HeadObject | NFR-8; D-17, D-50, D-53; services/chat/contract/api/media.ts | ok (5 min stated in code comment; viewing value not re-read in code) |
| Trusted key group, private key generated outside Terraform | D-117 | ok |
| Secrets only in SSM; put-secrets.sh; data sources read-only; two random_password secrets | AGENTS.md rule 4; terraform/live/dev/ssm.tf | ok |
| Secrets copied into Lambda environment variables and into state | terraform/live/dev/ssm.tf comment "value does land in Terraform state"; services.tf environment merge; vision F5 | ok |
| State bucket private, versioned, AES-256 | terraform/bootstrap/state.tf | ok |
| Only the ai service reads its keys from SSM at cold start; fail-closed kill switch | D-142; terraform/live/dev/event-bus.tf ai_ssm policy | ok |
| gitleaks over all history in make supply-chain and ci-full | D-128; Makefile lines 142-148, 232 | ok |
| Execution role per function: logs only, extras by flag; matrix in figure 11-4 | terraform/modules/service/main.tf; terraform/live/dev/event-bus.tf lines 117-131; websocket.tf; event-bus module | ok; row "other consumers" from module sqs policy at event-bus main.tf line 213 |
| CI role OIDC, trust scoped to repository, two subject spellings, no terraform apply | terraform/bootstrap/oidc.tf | ok |
| prod IAM fence kept after D-141 | D-141 | ok |
| Supply chain controls and baseline of 2026-10-27 (two bundles, eight Lambda bundles) | docs/design/supply-chain.md | ok |
| AI guard order: kill switch and consent, cache, reserve, provider; $0.05 and $2.00; 60 s; 1,500 ms | services/ai/internal/application/execute-text.ts lines 29-67; D-142, D-143 | ok |
| Privacy notice version 2026-11-15 | D-142 section 8 | ok |
| Moderation needs no consent and is free | D-142 table | ok |
| AI live check not done; provider 503 on 2026-11-18 | report/qa/qa-run-2026-11-18.md; QA report 2026-11-17 | ok |
| Cost: $0.10 to $1.00 (architecture.md section 4), about $0.50 (vision section 11, compute-migration) | docs/architecture.md section 4; docs/plan/architecture-vision.md section 11; docs/plan/compute-migration.md | ok; modelled, vision marks some prices unverified |
| Free tier facts (Lambda, CloudFront, SNS, SQS, DynamoDB free; S3, API Gateway were 12-month) | docs/ops/aws-account.md | ok |
| $1 per million HTTP API requests after the free year | D-99 consequences | ok |
| API Gateway WebSocket about $0.72 per month for 200 users | architecture-vision.md section 11 table (AppSync row) | ok, modelled |
| Neon free: 0.25 CU, scale to zero, 100 CU-hours per project | D-129 | ok |
| X-Ray not enabled | grep tracing_config/xray in terraform/modules and terraform/live/dev: no hit | ok |
| No AWS Budgets, alarm_actions empty | grep aws_budgets: none; modules default alarm_actions; vision F7, F14 | ok |
| AI ceiling about $60 for 30 days | arithmetic: 30 x $2.00 (our calculation, labelled as a bound) | ok |
| ECS stage about $20 extra ($12 + $8), cumulative $24 to $26 | architecture-vision.md section 11 | ok |
| D-02: about $102 per month, break-even about 3,000 connections | docs/decisions.md D-02 | ok |
| Vision Stage 3 items and WAF $8 to $10 | architecture-vision.md section 7 | ok |
| Domain phufamily.com is the owner's family domain, zone managed elsewhere | terraform/live/dev/domain.tf header comment | ok; price is a \todo |

Open \todo in the chapter: measured AWS Cost Explorer month, Neon and Supabase usage; domain price.

Figures: scripts/ch11_figs.py (kit style). Cost bars use estimates only; no invoiced number is drawn.
