# Cut-over: notification and ai to their own Neon projects (D-184)

Moves the data of two services from the shared Supabase database to a Neon project each, the way
chat and analytics were moved (D-129), without touching Supabase's copy. **Dev only** (D-141).
Run it from **this branch's checkout**, and merge after step (e): the CI deploy of `notification` and
`ai` would otherwise publish the new `DATABASE_URL` before the data is there.

Nothing here is automatic. Every command below that writes to AWS or Neon is for a person to run.

## What moves, and why it is small

| Service | Tables | Writers to stop | Size |
| --- | --- | --- | --- |
| notification | `notification.notifications`, `public.processed_events` (the `notification` handler's rows only) | the SQS consumer `ott-events-dev-notification` | MB-scale |
| ai | `ai.usage_ledger`, `ai.usage_daily`, `ai.consent`, `ai.result_cache` | the HTTP function `ott-ai-dev` | MB-scale |

Neither reads another service's tables (D-184's audit), so there is no copy to seed and no event to
add: the move is the rows plus a connection string.

## Order

```
(a) terraform apply          creates 4 Neon projects (2 + 2 DR twins) and their SSM parameters
(b) make db-migrate-cloud    creates the schemas in the two new databases
    pause                    stop each service's writers
(c) copy data                scripts/copy-service-data.sh, per-table COPY, counts + md5 verified
(d) redeploy                 the two functions' `live` alias gets the new DATABASE_URL
    resume
(e) verify
(f) leave the old schemas for N days, then drop them by hand
```

### (a) Terraform

```bash
export AWS_PROFILE=workflow-agent-810           # docs/ops/aws-account.md
terraform -chdir=terraform/live/dev init -backend-config=backend.hcl
terraform -chdir=terraform/live/dev plan
```

Read the whole plan. Expected: **14 to add** (per service: `neon_project.service` and `.dr`, three
SSM URL parameters (pooled, direct, DR direct), and a stale and a slow backup alarm), changes in place
to the backup and DR modules' IAM, to `BACKUP_TARGETS` and `RESTORE_TARGETS`, and to the `DATABASE_URL`
and `DB_TLS` of `ott-ai-dev` and `ott-events-dev-notification`. The two new **stale** alarms count
missing data as breaching and reach ALARM 26 hours after creation unless a backup has succeeded: the
`make deploy-backup FLAGS=--run` in step (d) is what prevents that. **0 to destroy. If the plan destroys or replaces any `neon_project`,
stop:** `prevent_destroy` will refuse it, and the cause is a name or region edit.

Neon Free allows a limited number of projects per organisation; this takes the account from five to
nine. Read the Neon console before applying.

```bash
terraform -chdir=terraform/live/dev apply
```

A function's environment change lands on `$LATEST` only. **The `live` alias keeps its old version,
so both services keep running on Supabase until step (d).** (This is what makes the order safe, and why
`make db-migrate-cloud` before this step fails with a missing SSM parameter.)

Check the 4 KB environment cap, which Lambda enforces at publish:

```bash
for fn in ott-ai-dev ott-events-dev-notification; do
  aws lambda get-function-configuration --function-name "$fn" --query Environment.Variables --output json | wc -c
done        # each well under 4096; the change is one value swapped and "DB_TLS": "verify" added
```

### (b) Schema

```bash
OTT_ENV=dev make db-migrate-cloud
```

Applies every owner's new migrations into the database it lives in. For `notification` and `ai` that is
the new Neon project, from zero: the baseline, then `processed_events` (notification only) and row
level security. Other owners report `0 applied`.

### Pause, copy, redeploy, resume

```bash
./scripts/copy-service-data.sh pause notification cloud   # disables the queue mapping; events wait in SQS
./scripts/copy-service-data.sh pause ai cloud             # reserved concurrency 0: callers get 429

./scripts/copy-service-data.sh copy notification cloud --exact
./scripts/copy-service-data.sh copy ai cloud --exact
```

`copy` reads Supabase and writes only the new database. Per table it prints the source count, the rows
newly written, the target count, and `ok, md5 equal`. It exits non-zero, and tells you not to
resume, on any mismatch. It is **idempotent**: running it again changes nothing, and without `--exact`
it also tolerates rows the new database has written since (use that form after a resume).

**(d) Redeploy** so each function's `live` alias gets the new environment. The ai smoke would fail while
the function is throttled, so skip it here and run it after resume:

```bash
make deploy-service SERVICE=notification ENTRYPOINT=sqs FLAGS="--no-wait"
make deploy-service SERVICE=ai FLAGS="--no-smoke --no-wait"
make deploy-backup FLAGS=--run     # backup Lambda, now five targets; takes one backup now
make deploy-restore                # Sydney restore Lambda, five targets

./scripts/copy-service-data.sh resume notification cloud
./scripts/copy-service-data.sh resume ai cloud
```

### (e) Verify

```bash
# 1. the alias points at Neon (credentials masked)
for fn in ott-ai-dev ott-events-dev-notification; do
  aws lambda get-function-configuration --function-name "$fn" --qualifier live \
    --query 'Environment.Variables.DATABASE_URL' --output text | sed -E 's#//[^@]*@#//***@#'
done                                                     # a *.neon.tech host, not *.supabase.com

# 2. the AI path, through CloudFront
./scripts/smoke-ai.sh

# 3. notification: send a chat message in dev, then count in the NEW database
psql "$(aws ssm get-parameter --with-decryption --name /ott-chat/dev/neon/notification-database-url-direct \
        --query Parameter.Value --output text)" \
  -c "select count(*), max(created_at) from notification.notifications"

# 4. queues and alarms: the notification DLQ is empty, ott-events-dev-notification-errors and ott-ai-dev-errors are OK

# 5. backups: the first run holds all five databases
aws logs tail /aws/lambda/ott-backup-dev --since 15m | grep BackupSuccess    # five lines, "BackupSuccess":1
make dr-check                                            # 5 rows; the Sydney replica catches up within a day
```

Then merge. Roll-back before merging is below.

### (f) The old schemas

Leave `notification` and `ai` in Supabase untouched for **N days (14 suggested)**. They are frozen: nothing
writes them, they are no longer in the Supabase backup, and they are what a rollback points at. After N
days, with step (e) green for all of them, a person drops them. This is deliberately not a migration:

```sql
-- Supabase, as the owner, once, by hand
drop schema notification cascade;
drop schema ai cascade;
delete from public.processed_events where handler = 'notification';
delete from public.service_migrations where service in ('notification', 'ai');
```

## Roll-back

Before (d): nothing has moved; drop the new databases' rows or leave them. After (d): remove the
`notification` and `ai` entries from `service_database_environment` in `neon.tf`, `terraform apply`,
and redeploy both functions. They return to Supabase, whose frozen copy is **as of the pause**: whatever
was written to Neon since is not copied back (the script goes one way). That is the price of the
pause being short and the window being a day or two, and the reason to run (e) promptly.

## Local development

After pulling this change:

```bash
make dev-up        # starts neon-notification (54434) and neon-ai (54435) beside the others
make db-migrate    # builds both schemas, empty
```

The one PgBouncer reads its database list at start. If it was already running, recreate it so it
knows the two new ones: `docker compose up -d --force-recreate neon-pooler` (`make dev-up` does it when
the compose file changed).

Your old local data is still in the Supabase stand-in's frozen schemas. To bring it across (the same
script, local defaults):

```bash
./scripts/copy-service-data.sh copy notification --exact
./scripts/copy-service-data.sh copy ai --exact
```

`make db-reset` rebuilds all four stand-ins from zero. Integration tests for the two services open their
own database (`NOTIFICATION_DATABASE_URL`, `AI_DATABASE_URL`, default the stand-ins above); `make db-branch
NAME=…` prints both for a private copy.
