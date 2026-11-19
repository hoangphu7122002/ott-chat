# Region failover and failback (Singapore to Sydney)

Decision D-162. Status of the pieces: [`disaster-recovery.md`](disaster-recovery.md). **Manual**, RTO about 2 to 4 h, **RPO up to 24 h**: everything after the newest Sydney dump is lost, and everyone signs in again (the new Supabase project has new JWT keys).

Steps marked (needs `live/dev-dr`) work only after that stack exists; until then they mean running the same Terraform in ap-southeast-2 by hand.

## Failover
1. **Declare it.** If Singapore still answers, stop its writers (`cutover-chat.sh pause`). Do **not** run Terraform in `live/dev`.
2. **Newest dump**: `aws s3 ls s3://<backup bucket replica>/ --region ap-southeast-2 --recursive | tail`. Note the manifest `finishedAt`; that is the data-loss line.
3. **Data targets** (already created, empty): Supabase Sydney, Neon `ott-chat-dr` and `ott-analytics-dr`. URLs: SSM `/ott-chat/dev/dr/*` (Singapore SSM may be down: keep a copy in the operator's password manager).
4. **Supabase setup**: Site and redirect URLs, Google OAuth callback, SMTP, `{{ .Token }}` templates. Write its URL, anon key and DB URL into Sydney SSM.
5. **Stack up** (needs `live/dev-dr`): `terraform -chdir=terraform/live/dev-dr apply -var dr_active=true` (turns on schedules, consumers, alarms).
6. **Restore**: migrations from the dump's commit, `\copy` with `session_replication_role = replica`, load `auth.users` and `auth.identities`, `setval` the sequences, move chat `seq` to restored max + 1,000,000, refill the copies (`cutover-*.sh copy`). Steps 4 to 5 of `scripts/db-restore-drill.sh` are the template.
7. **Pick up the new URLs**: apply again, then deploy every function (the alias pins the old environment) and rebuild web and admin with the Sydney WebSocket and Supabase URLs.
8. **Edge**: CloudFront origins `api-http`, `s3-web`, `s3-media` to Sydney on both distributions, then invalidate `/*`. DNS does not change.
9. **Check**: run the smokes against Sydney, take a manual backup there, tell users what was lost.

## Failback (planned time)
1. Stop Sydney's writers, take a fresh Sydney backup.
2. Restore into fresh or truncated Singapore databases; move `seq` again.
3. Copy back media written in Sydney: `aws s3 sync` Sydney to Singapore (CRR is one way).
4. Point Singapore SSM at those databases; `terraform apply live/dev` puts the CloudFront origins back (expect only in-place updates); deploy, `deploy-web`.
5. Decide whether Supabase users go back (they sign in again) or the Sydney project stays.
6. Set `dr_active = false`. The Sydney Neon projects have `prevent_destroy`: lift it on purpose, after a last dump.

## Pitfalls
- Outbox relays must never run in both regions.
- A CloudFront change made by CLI drifts from `live/dev` state; do not apply `live/dev` while failed over.
- Sessions, MFA factors and JWT keys are not backed up.
- Rotate the Supabase Sydney DB password and secret key (they were shared in chat).
