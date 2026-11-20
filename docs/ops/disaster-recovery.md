# Disaster recovery (region level): status

Strategy: **pilot light, no Lambda running**. Singapore (ap-southeast-1) is primary; Sydney (ap-southeast-2) holds data copies and nothing that runs. Backups run **once a day** (RPO up to 24 h). Idle cost about $0. Built by PRs #231 (config), #232 (`live/dev-dr`, replica buckets), #235 (replication) and the daily-restore PR.

Updated 2026-11-19. Legend: DONE / TODO / DEFERRED.

## Data targets in Sydney
| Item | Status | Note |
|---|---|---|
| Supabase project Sydney (identity, Auth) | DONE | Created by hand. Session pooler on port 5432 for restore. URL and keys in SSM `/ott-chat/dev/dr/supabase-sydney-*`. Rotate the DB password and secret key (they were pasted in chat) |
| Neon projects Sydney (chat, analytics, notification, ai; the last two D-184) | DONE | `terraform/live/dev/neon-dr.tf`, scale to zero kept, no replication, `prevent_destroy`. URLs in SSM `/ott-chat/dev/dr/neon-*-database-url-direct` |
| Daily dump (Neon + Supabase) to S3 Singapore | DONE | D-151, `backup.tf`, 19:00 UTC |
| Daily restore into the Sydney DBs | DONE | Lambda `ott-dr-restore-dev` (Singapore), 20:00 UTC, `terraform/live/dev/dr-restore.tf`, code `tools/backup/src/restore*.ts`. Also keeps the Supabase free project from pausing |

## Replication and stack
| Item | Status | Note |
|---|---|---|
| Config `dr_region = ap-southeast-2` | DONE | `terraform/config/aws` (#231) |
| Sydney root `live/dev-dr`, state in a Sydney bucket | DONE | `ott-tfstate-dr-810412312423`; `dr_active = false`; holds only the two replica buckets (#232) |
| Replica buckets (backup, media) | DONE | `ott-backups-dev-<acct>-dr`, `ott-media-dev-<acct>-dr`: versioned, SSE-S3, TLS-only, `prevent_destroy`, Singapore's lifecycle copied |
| S3 cross-region replication Singapore to Sydney | DONE | `terraform/live/dev/replication.tf`, role `ott-s3-replication-dev`. Backups: delete markers not replicated. Media: replicated. Existing objects copied once with `aws s3 sync` |
| Idle cost guard `scripts/dr-idle-audit.sh` (`make dr-idle-audit`) | DONE | Fails on alarms, enabled pollers, rules, schedules, KMS keys, VPC/NAT/LB, health checks, ECR, and any Lambda/API/queue/table in `dev-dr` |
| `make dr-check` | DONE | Newest Sydney manifest age per database, replication status, last restore |
| Sydney Lambda / API / DynamoDB / SQS stack (module switches, `make deploy-dr`) | DEFERRED | Every part of it adds cost or a second thing to keep in step with each release. `live/dev-dr` stays free of compute; the failover builds it (RTO 2 to 4 h) |
| CloudWatch alarm on the restore | DEFERRED | The account is past CloudWatch's 10 free alarms (34 exist); each new one is $0.10 a month. The run logs one `RestoreResult` JSON line per database instead |
| Failover and failback runbook `dr-failover.md`, D-162 | DONE | Docs only |
| Singapore `terraform plan` clean | DONE | Checked 2026-11-19 after the `org_id` fix |

## Bootstrap of `live/dev-dr` (once, by hand)
State is in Sydney so a Singapore outage cannot take it: bucket `ott-tfstate-dr-810412312423` (versioned, SSE-S3, private, TLS-only), created by an admin with `scripts/dr-bootstrap-state.sh` (plain `aws s3api` puts, idempotent). Then:
```bash
export AWS_PROFILE=workflow-agent-810
terraform -chdir=terraform/live/dev-dr init -backend-config=backend.hcl
terraform -chdir=terraform/live/dev-dr apply        # the two Sydney replica buckets, nothing else
make dr-idle-audit                                  # must print OK
```
Order for a new environment: `dev-dr` first (the destination must exist and be versioned), then `live/dev` (`replication.tf`), then copy what already exists, once:
```bash
aws s3 sync s3://ott-backups-dev-<acct> s3://ott-backups-dev-<acct>-dr --source-region ap-southeast-1 --region ap-southeast-2
aws s3 sync s3://ott-media-dev-<acct>   s3://ott-media-dev-<acct>-dr   --source-region ap-southeast-1 --region ap-southeast-2
```
Check that a new object replicates: `aws s3api head-object --bucket <source> --key <key> --query ReplicationStatus` goes `PENDING` then `COMPLETED`, and the copy reports `REPLICA`. (Verified 2026-11-19 with a probe object under `daily/_crr-probe/`: `REPLICA`, AES256.)

## The daily restore
`ott-dr-restore-dev` runs at 20:00 UTC, an hour after the backup, **in Singapore**: a Sydney function would be a second stack to keep in step, and with Singapore gone there is nothing to restore. Per database it:
1. picks the newest dump in the replica whose manifest **and** every table object have arrived (replication does not order objects);
2. applies the owners' migrations (zipped beside the code, same ledger as `service-migrate.sh`), so the standby schema follows git;
3. per table, in one transaction: truncate, `COPY` from the gzip (sha256 checked first), compare `count(*)` with the manifest, commit. A table that fails is rolled back and recorded; the rest still load;
4. sets the sequences to the dump's last values.

Rules it follows:
- `auth.users` loads first (its truncate cascades to `auth.identities`, sessions, refresh tokens, which are rebuilt by signing in).
- Triggers do not fire (the outbox would re-emit every row): `session_replication_role = replica` where the role may set it (the Supabase `postgres` role can), otherwise the table's own user triggers are disabled inside the transaction (the Neon project owner). The role is never elevated.
- `public.service_migrations` is not restored: the standby keeps its own ledger of what its schema has.
- Chat `seq` is moved forward only at failover, not daily.
- Output: one `RestoreResult` JSON line per database in `/aws/lambda/ott-dr-restore-dev`: dump stamp, dump `finishedAt`, tables loaded, failures with SQLSTATE, row counts per table. No row data, no connection string.
- Deploy: `make deploy-restore` (`FLAGS=--run` restores now and wakes both Sydney Neon projects once). Run `make dr-check` to see the last result.

First run, in Lambda, 2026-11-19, from the 2026-11-18 dump: **supabase** 17 tables, 1,819 rows (`auth.users` 18, `auth.identities` 11, `identity.profiles` 20) in 20 s; **chat** 9 tables, 800 rows (`chat.messages` 450) in 11 s; **analytics** 11 tables, 559 rows in 13 s. No table failed. A second run is idempotent (0 migrations, same counts).

## Idle cost (estimated from the sizes above, rounded up)
| Resource | A month, idle |
|---|---|
| State bucket and the two replica buckets (media 65 MB, dumps 0.3 MB, noncurrent versions) | under $0.01 |
| Replication (per-GB transfer and PUTs on a few MB of new objects) | under $0.01 |
| IAM roles, EventBridge rule, Lambda function and alias, log group | $0 |
| Restore Lambda: about 30 runs, 1 GB, under 40 s: roughly 1,000 GB-s of 400,000 free | $0 |
| Neon Sydney: each run keeps a 0.25 CU compute awake about 5.5 min: about 0.7 CU-h a month each, of the Free plan's 100 | $0 |
| Supabase Sydney (Free) | $0 |
| KMS, VPC, NAT, ALB, ECR, health checks, alarms | not created |

## Not doing
Neon logical replication (keeps compute awake, burns the free CU-hours), continuous `auth.users` sync (nobody has proven it), Route 53 health checks and automatic failover, restore drill (user decision), customer-managed KMS, hourly backups (RPO stays 24 h).

## Known limits
- RPO up to 24 h; users sign in again after a failover (new JWT keys).
- Failover is manual; RTO about 2 to 4 h until the Sydney stack is pre-built (deferred).
- Neon and Supabase failover has no official runbook and no public case study; treat it as designed, not proven.
- If the 19:00 backup fails, the Sydney data stays a day older: `make dr-check` exits 1 when a manifest is over 26 h old.
- Restoring `auth` assumes the Sydney GoTrue columns equal Singapore's; a difference shows up as a recorded table failure, not a silent skip.
