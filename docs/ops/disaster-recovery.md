# Disaster recovery (region level): status

Strategy: **pilot light, no Lambda running**. Singapore (ap-southeast-1) is primary; Sydney (ap-southeast-2) holds data copies and an idle stack. Backups run **once a day** (RPO up to 24 h). Target idle cost about $0 to $2 a month. Plan detail: PRs 0 to 8 below.

Updated 2026-11-19. Legend: DONE / TODO / DEFERRED.

## Data targets in Sydney
| Item | Status | Note |
|---|---|---|
| Supabase project Sydney (identity, Auth) | DONE | Created by hand, empty. Session pooler on port 5432 for restore. URL and keys in SSM `/ott-chat/dev/dr/supabase-sydney-*`. Rotate the DB password and secret key (they were pasted in chat) |
| Neon projects Sydney (chat, analytics) | DONE | `terraform/live/dev/neon-dr.tf`, scale to zero kept, no replication, `prevent_destroy`. URLs in SSM `/ott-chat/dev/dr/neon-*-database-url-direct` |
| Daily dump (Neon + Supabase) to S3 Singapore | DONE | D-151, `backup.tf`, 19:00 UTC |
| Daily restore into the Sydney DBs | TODO | New schedule or runbook step; keeps the Supabase free project from pausing |

## Replication and stack
| Item | Status |
|---|---|
| S3 cross-region replication, backup + media buckets to Sydney | TODO (PR4, PR5) |
| Sydney Terraform root `live/dev-dr` (state in a Sydney bucket) | TODO (PR3, PR6) |
| Module switches (IAM suffix, alarms, schedules, consumers off) | TODO (PR2) |
| Idle cost guard script `dr-idle-audit.sh` | TODO |
| `make deploy-dr` + `dr-check` (keep Sydney code in sync) | TODO (PR7) |
| Failover and failback runbook `dr-failover.md`, decision D-162 | DONE (PR8, docs only) |
| Singapore `terraform plan` clean ("No changes", checked 2026-11-19; the old `org_id` drift is gone) | DONE (PR0) |

## Bootstrap of `live/dev-dr` (once, by hand)
State is in Sydney so a Singapore outage cannot take it: bucket `ott-tfstate-dr-810412312423` (versioned, SSE-S3, private, TLS-only), created by an admin with `scripts/dr-bootstrap-state.sh` (plain `aws s3api` puts, idempotent). Then:
```bash
export AWS_PROFILE=workflow-agent-810
terraform -chdir=terraform/live/dev-dr init -backend-config=backend.hcl
terraform -chdir=terraform/live/dev-dr apply        # Sydney replica buckets, nothing else
scripts/dr-idle-audit.sh                            # must print OK
```
`dev-dr` holds the two replica buckets (`ott-backups-dev-<acct>-dr`, `ott-media-dev-<acct>-dr`; SSE-S3, `prevent_destroy`). Apply it before the replication in `live/dev`.

## Not doing
Neon logical replication (keeps compute awake, burns the free CU-hours), continuous `auth.users` sync (nobody has proven it), Route 53 health checks and automatic failover, restore drill (user decision), customer-managed KMS.

## Known limits
- RPO up to 24 h; users sign in again after a failover (new JWT keys).
- Failover is manual; RTO about 2 to 4 h until the stack is pre-built.
- Neon and Supabase failover has no official runbook and no public case study; treat it as designed, not proven.
