# Region failover and failback (Singapore to Sydney)

Decision D-162. Status of the pieces: [`disaster-recovery.md`](disaster-recovery.md). **Manual**, RTO about 2 to 4 h, **RPO up to 24 h**: everything after the newest Sydney dump is lost, and everyone signs in again (the new Supabase project has new JWT keys).

**What exists today:** the Sydney data is loaded every day. Dumps and media are replicated to the `-dr` buckets, and `ott-dr-restore-dev` restores the newest dump into the Sydney Supabase and Neon projects at 20:00 UTC. `live/dev-dr` holds only the replica buckets: **there is no Sydney compute** (deferred to keep idle cost at $0), so step 5 means building the stack in ap-southeast-2, and most of the RTO is that. Run `make dr-check` first: it shows how old the Sydney data is.

## Failover
1. **Declare it.** If Singapore still answers, stop its writers (`cutover-chat.sh pause`). Do **not** run Terraform in `live/dev`.
2. **Newest dump**: `make dr-check`, or `aws s3 ls s3://ott-backups-dev-<acct>-dr/daily/ --region ap-southeast-2 --recursive | grep manifest | tail`. Note the manifest `finishedAt`; that is the data-loss line.
3. **Data targets** (created **and loaded daily**): Supabase Sydney, Neon `ott-chat-dr`, `ott-analytics-dr`, `ott-notification-dr` and `ott-ai-dr` (the last two since D-184). URLs: SSM `/ott-chat/dev/dr/*` (Singapore SSM may be down: keep a copy in the operator's password manager). If the last `RestoreResult` recorded a failed table, re-run the restore (step 6) before opening.
4. **Supabase setup**: Site and redirect URLs, Google OAuth callback, SMTP, `{{ .Token }}` templates. Write its URL, anon key and DB URL into Sydney SSM.
5. **Stack up**: stop the daily restore first so nothing overwrites Sydney (`aws events disable-rule --name ott-dr-restore-dev --region ap-southeast-1`; if Singapore is unreachable it is not running anyway). Then add the service, API and WebSocket modules to `live/dev-dr` (copy `live/dev`; provider region is already `dr_region`; gate every compute resource with `count = var.dr_active ? 1 : 0`), `terraform apply -var dr_active=true`, and ship each function with `scripts/deploy-service.sh`. `make dr-idle-audit` fails once compute exists: that is its job, so run it only for the idle state.
6. **Restore, failover-only part**: the daily run already loaded the data (migrations, `auth.users`, `auth.identities`, sequences). What is left: move chat `seq` to restored max + 1,000,000 (`setval`), refill the copies (`cutover-*.sh copy`). To restore again on demand: `make deploy-restore FLAGS=--run` (before disabling the rule), or invoke `ott-dr-restore-dev:live`. Steps 4 to 5 of `scripts/db-restore-drill.sh` are the manual template.
7. **Pick up the new URLs**: apply again, then deploy every function (the alias pins the old environment) and rebuild web and admin with the Sydney WebSocket and Supabase URLs.
8. **Edge**: CloudFront origins `api-http`, `s3-web`, `s3-media` to Sydney on both distributions, then invalidate `/*`. DNS does not change. The media replica (`ott-media-dev-<acct>-dr`) is the `s3-media` origin.
9. **Check**: run the smokes against Sydney, take a manual backup there, tell users what was lost.

## Failback (planned time)
1. Stop Sydney's writers, take a fresh Sydney backup.
2. Restore into fresh or truncated Singapore databases; move `seq` again.
3. Copy back media written in Sydney: `aws s3 sync` Sydney to Singapore (CRR is one way).
4. Point Singapore SSM at those databases; `terraform apply live/dev` puts the CloudFront origins back (expect only in-place updates); deploy, `deploy-web`.
5. Decide whether Supabase users go back (they sign in again) or the Sydney project stays.
6. Set `dr_active = false` and enable the daily restore again (`aws events enable-rule --name ott-dr-restore-dev --region ap-southeast-1`) only once Singapore is primary. The Sydney Neon projects have `prevent_destroy`: lift it on purpose, after a last dump.

## Pitfalls
- Outbox relays must never run in both regions.
- The daily restore truncates and reloads the Sydney databases: it must be disabled before Sydney takes writes.
- A CloudFront change made by CLI drifts from `live/dev` state; do not apply `live/dev` while failed over.
- Sessions, MFA factors and JWT keys are not backed up.
- Rotate the Supabase Sydney DB password and secret key (they were shared in chat).
