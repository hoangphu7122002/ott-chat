# Backups and the restore drill

Written for: whoever is on call when a database is lost, and whoever runs the monthly drill.
Decision: [D-151](../decisions.md). Vision: [`architecture-vision.md`](../plan/architecture-vision.md) F3, F4, F10.

**RPO ≤ 24 h as built** (one backup a day). **RTO** is not yet measured: the drill prints the restore time of
today's data (seconds); production RTO is the time to create an empty database plus that.

## What exists

| | |
|---|---|
| What | the five databases: **supabase** (public, identity, `auth.users`, `auth.identities`), and one Neon project each for **chat**, **analytics**, **notification**, **ai** (D-184) |
| Format | one gzip of `COPY … TO STDOUT` text per table + `manifest.json` per run. **Data only** — the schema is the migrations in git |
| Where | S3 `ott-backups-dev-<account id>`: private, versioned, SSE-S3, TLS-only. `terraform output backup_bucket_name` |
| When | `cron(0 19 * * ? *)` = 19:00 UTC = **02:00 Ho Chi Minh**, every day. One run, five databases one after another |
| Kept | `daily/` 14 days · `weekly/` (the Sunday-UTC run, copied) 56 days · replaced versions 7 days |
| Code | `tools/backup` → `make deploy-backup` · Terraform `terraform/live/dev/backup.tf`, `terraform/modules/backup` |
| Alarms | `ott-backup-dev-<db>-stale` (no success in 26 h) · `ott-backup-dev-<db>-slow` (a run over 10 of 15 min) · `ott-backup-dev-errors` |

```
s3://<bucket>/
  daily/chat/20261118T190000Z/chat.messages.copy.gz   one object per table
  daily/chat/20261118T190000Z/manifest.json           written last: no manifest = not a backup
  weekly/chat/20261115T190000Z/…                      a copy of that Sunday's daily
```

`manifest.json` carries, per table: rows, compressed and raw bytes, sha256, the column list; plus the sequences'
last values, the server version and the run's duration. The drill and a real restore both read it.

Nothing secret is in the bucket's key names, the function's environment or its logs: the function is handed the
SSM parameter **names** and reads the connection strings itself (rule 4).

The dumps are also replicated to Sydney and restored there every day: [`disaster-recovery.md`](disaster-recovery.md), `make dr-check`.

## Is it working? (30 seconds)

```bash
export AWS_PROFILE=workflow-agent-810 AWS_REGION=ap-southeast-1
B=$(terraform -chdir=terraform/live/dev output -raw backup_bucket_name)
aws s3 ls "s3://$B/daily/" --recursive | grep manifest.json | tail -3     # newest per database
aws logs tail /aws/lambda/ott-backup-dev --since 26h | grep BackupSuccess  # one JSON line per database
aws cloudwatch describe-alarms --alarm-name-prefix ott-backup-dev --query 'MetricAlarms[].[AlarmName,StateValue]' --output text
```

Each log line has `BackupSuccess` (1/0), `BackupRows`, `BackupBytes`, `BackupDurationMs` and, on failure, `error`
(a connection string is replaced by `<url>`). The **stale** alarms e-mail the team through the SNS topic `ott-alerts-dev`
(`stale_alarm_actions` in `live/dev/backup.tf`, D-160); the **slow** alarm is informational and shows only in the console.

## First deploy

1. A human reads the plan and applies: `terraform -chdir=terraform/live/dev plan`, then `apply` (D-70; CI cannot).
   Read the **whole** plan. The old `org_id` drift on the two Neon projects is gone: on 2026-11-19 `plan` on main
   printed "No changes". If a plan ever wants to replace a `neon_project`, that is not your change, and **must not
   be applied blind**; the dumps are what make it survivable.
2. `make deploy-backup FLAGS=--run` — ships the code, takes one backup now (wakes the four Neon projects once).
3. `aws s3 ls` as above; five manifests.
4. `make db-restore-drill BACKUP_BUCKET=$B` against the local stack (`make dev-up` first). It must end `✓` for each of the five targets (name some to drill only those, `scripts/db-restore-drill.sh --dir … notification ai`). Known: the `supabase` target applies identity's baseline into a fresh database, which needs an `auth` schema; on a local Supabase whose new databases lack one it stops there with `schema "auth" does not exist`, as it did before D-184.
5. The `…-stale` alarms leave ALARM within 26 hours of the first success, not before: no data counts as breaching.

## The monthly restore drill

```bash
make dev-up                                   # local Supabase + the four Neon stand-ins
AWS_PROFILE=workflow-agent-810 make db-restore-drill BACKUP_BUCKET=$B   # the newest daily in S3
make db-backup-local && make db-restore-drill                           # no AWS: dump local, restore local
KEEP=1 make db-restore-drill …                                          # keep ott_drill_<db> to look inside
```

For each database it picks the newest `daily/` manifest, downloads it, **checks each file's sha256**, creates
`ott_drill_<db>` on the local server, applies the owners' migrations, loads every table, resets sequences, and
compares `count(*)` with the manifest's row count — **one line per table, exit 1 on any mismatch**. It refuses any
host that is not `127.0.0.1`/`localhost`, and never prints a connection string.

Record the date, dump stamp and restore time in the monthly note. A failed drill is an outage of the backup, not a
curiosity: fix it the same day. What it proves and does not:

| Proves | Does not prove |
|---|---|
| every table's file is intact (sha256) and loads | that GoTrue accepts a restored `auth.users` (the drill uses a text-column stand-in; see below) |
| the migrations in git still build the schema from empty | restore time at production size (measure it when the data is 100× larger) |
| row counts equal what was dumped, table by table | that the S3 bucket is readable from a *different* account |

Measured locally on 18 Nov 2026 (no network): 3 databases, 34,030 rows, 1.7 MB gzipped, dumped in about 0.5 s in total,
restored and verified in 3 s + 1 s + 0 s. A 2,000,000-row, 209 MB table dumps in 19.7 s to 79 MB, 460 MB resident.

## Restoring for real

Which loss decides how much you get back. **First**, if the damage is under 6 hours old and the database is Neon:
use Neon's own restore (console → Branches → Restore), which is in place, to the second, and loses nothing — it
beats any dump. Otherwise:

1. **Stop the writers** so nothing lands in a database about to be replaced. `scripts/cutover-chat.sh pause` sets
   chat's writers to concurrency 0; do the same for identity and analytics from the console if the script does not cover them.
2. **Pick the dump.** `aws s3 ls "s3://$B/daily/<db>/"` — newest with a manifest. Older than that means the
   latest run failed: read `aws logs tail /aws/lambda/ott-backup-dev` first.
3. **Make an empty database**: a new Neon project (or a new Supabase project for `supabase`), same Postgres major
   (17). Take its **direct** connection string. Put it in a shell variable, not on a command line you will paste
   into a ticket: `export RESTORE_URL=…`.
4. **Build the schema from git at the dump's version.** The dump's own ledger (`public.service_migrations`) says
   which migrations it had; check out that commit, then, for each owner of that database:
   `OTT_DB_URL="$RESTORE_URL" ./scripts/service-migrate.sh <owner>`
   (supabase: `platform identity`; chat: `chat`; analytics: `analytics`; notification: `notification`; ai: `ai`).
5. **Load.** The loop is the middle of `scripts/db-restore-drill.sh` (steps 4 and 5); copy it with `url="$RESTORE_URL"`
   and the `--s3` download. Per table it runs, in one session, `set session_replication_role = replica; truncate …;
   \copy "s"."t" (cols) from stdin` fed by `gunzip -c`. Triggers must be off: the outbox trigger would otherwise write
   new events for every restored row. Then `setval` every sequence in the manifest.
   **Sign-in (`auth.users`, `auth.identities`)** loads into a *Supabase project's* real `auth` schema, with the same
   `\copy`; sessions and refresh tokens are not backed up, so everyone signs in again.
6. **Advance `seq`** before any write: chat's ordering is a server-assigned `seq` (rule 11). Messages written after the
   dump are gone; `setval(…, restored_max + 1_000_000)` leaves a gap clients ignore and no collision with anything
   that outlived the loss (a copy in analytics, a client that saw a later `seq`). See the failover runbook in the vision, §5.3.
7. **Point the functions at it**: SSM `/ott-chat/dev/neon/<db>-database-url[-direct]` (or `database-url`) and the
   Terraform that reads them, then **redeploy the service** — a Lambda keeps the environment of the version its alias
   points at (deploying skill). Re-seed the copies other services keep (`cutover-*.sh copy`).
8. Run the smokes (`smoke-identity.sh`, `smoke-realtime.sh`, `smoke-statistics.sh`), then un-pause the writers.
9. Take a manual backup (`make deploy-backup FLAGS=--run`) and write down what was lost: everything after the dump's `finishedAt`.

## Improving the RPO to ≤ 1 hour

Cheapest first; each is a schedule or a tier, not a redesign.

| Step | RPO | Cost | Note |
|---|---|---|---|
| **Now**: daily at 02:00 | ≤ 24 h | ~$0 | |
| **Supabase hourly** (not doing: backups stay daily): a second schedule for the `supabase` target only (`rate(1 hour)`) | ≤ 1 h for sign-in and identity | ~$0 | Supabase Free is not metered by compute (D-145), so the poll costs nothing. Needs a short-lived **hourly tier** (`hourly/`, expire in 2 days) so 24 runs a day do not fill `daily/` |
| **Neon chat hourly** | ≤ 1 h | ~15 CU-hours a month for chat, of 100 | Each run keeps the compute awake the 5 minutes before it suspends: 24 × 5 min × 0.25 CU ≈ 0.5 CU-h a day. D-145 burned the whole Free allowance by keeping chat awake 24 h; this is a tenth of that, **on top of** real traffic. Check the usage after a week; back off to every 4 h if it climbs |
| **Neon logical replication** to a second Neon project | seconds | ≈ $19/month (Launch: the source never scales to zero) | Vision §5.2. Also gives the Sydney standby its data |
| **Move chat's dump to a container with `pg_dump`** | unchanged | ECR + image pipeline | Only when the `-slow` alarm fires: it changes how long a dump takes, not how often |
| Supabase PITR | minutes | ≈ $100/month (Pro + Small compute) | Rejected in the vision, §3.2 |

The alarm follows the cadence: change `stale_after_hours` in `terraform/modules/backup` and `STALE_AFTER_HOURS` in
`tools/backup/src/naming.ts` together (a test fails if they differ).

## Things that have actually broken

| Symptom | Cause |
|---|---|
| The run hangs on the second table of a database | postgres.js paused its socket and never resumed it after a COPY stream ended (fixed: `withoutBackpressure` in `postgres-source.ts`). A new database driver or major version needs the 2,000-row-table test run again |
| `…-stale` alarm in ALARM right after apply | no data counts as breaching; it clears after the first successful run |
| `…-stale` alarm never fires although the function is broken | an `INSUFFICIENT_DATA` is a different state: check `treat_missing_data = "breaching"` is still on the alarm |
| Restore says a relation does not exist | the migrations were applied from a different commit than the dump; step 4 |
| Drill: `local … database is not reachable` | `make dev-up`; the drill never touches anything but 127.0.0.1 |
| `table exceeds 209715200 compressed bytes` | one table passed the in-memory cap: stream the upload (S3 multipart) before raising it; D-151 §Why not `pg_dump` |
