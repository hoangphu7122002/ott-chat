# Hardening batch (dev) — what is done, what was tested

Security hardening that costs ~$0 and changes no behaviour a user sees. Dev is the only
environment (D-141). Each item is one small PR, applied by hand with `terraform apply`
(D-70), verified, then merged. Status is **DONE** only when the test column was run.

| Item | Status | PR |
|---|---|---|
| A. S3 refuses plain HTTP (web, admin, media; backup already did) | DONE | #234 |
| TLS 1.2 minimum on CloudFront | DONE (already) | none needed |
| B. CloudFront response headers policy (both distributions) | DONE | #237 |
| C. Budget (DONE, applied); Neon usage and uptime monitor (documented only) | DONE | #238 |
| D. SNS encryption (AWS-managed key) for the events topic only | DONE | #241 |
| E. DB TLS verify (`DB_TLS`): on for Neon (chat, analytics; notification and ai are written the same way by D-184, not yet applied); Supabase stays `require` | DONE | #249 |

## A. S3 deny non-HTTPS

`DenyInsecureTransport` (`Deny s3:*` to `*` when `aws:SecureTransport` is `false`) is a
statement **inside each bucket's one policy document** — `modules/frontend` (web and admin
bucket, one module instantiated twice) and `modules/media`. A bucket takes one policy, so a
second `aws_s3_bucket_policy` would clobber the CloudFront OAC statement. The backup bucket
already had it (`modules/backup`).

Plan was three in-place policy updates, nothing else (`0 to add, 3 to change, 0 to destroy`).

Tested after apply (2026-11-19):

| Check | Result |
|---|---|
| `https://chat.phufamily.com/`, `https://admin.chat.phufamily.com/` | 200 (CloudFront → OAC → S3 still reads) |
| `/api/v1/me` without token | 401 (API path untouched) |
| CloudFront signed URL for an `uploads/` object | unsigned 403, signed 200 with the body |
| presigned POST (what the browser uses for uploads), `https` | 204 |
| the same presigned POST over `http` | 403 |
| signed `HeadObject` on web, admin, media bucket over `http` (`--endpoint-url http://s3...`) | 403 Forbidden on all three |
| the same call over `https` | 200 / 404 (allowed) |
| `aws s3 cp` (SDK default, https) | uploads fine |

Not run: sign-in through the real client (the smoke scripts need a `.env`, which the agent was
not permitted to copy). The Lambda functions use the AWS SDK, which is https by default; no
`AWS_ENDPOINT_URL` is set in any deployed function.

**Rollback:** delete the `DenyInsecureTransport` statement from the two modules and apply.

## TLS 1.2 minimum on CloudFront — already in place

Both distributions use a custom ACM certificate (`chat.phufamily.com`,
`admin.chat.phufamily.com`), so `modules/frontend` already sets
`minimum_protocol_version = "TLSv1.2_2021"`. The `TLSv1` fallback in that file applies only to
a distribution with no certificate (the default `*.cloudfront.net` certificate cannot take a
higher floor); neither distribution is in that case. Nothing to change.

## B. CloudFront response headers policy

One `aws_cloudfront_response_headers_policy` per distribution (`modules/frontend`), attached to the
default behaviour and to every ordered one (`/downloads/*`, `/api/v1/*`, `/uploads/*`,
`/avatars/*`), so no path is left out. The `/uploads/*` behaviour still requires a signed URL
(`trusted_key_groups` untouched).

| Header                               | Value                                              | Why                                                                                                                                                                                                                                                                  |
| ------------------------------------ | -------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `Strict-Transport-Security`          | `max-age=86400`                                    | One day to start. No `includeSubDomains`, no `preload`: both are hard to take back. Raise to 1 week, 1 month, 1 year in steps.                                                                                                                                        |
| `X-Content-Type-Options`             | `nosniff`                                          |                                                                                                                                                                                                                                                                        |
| `X-Frame-Options`                    | `SAMEORIGIN`                                       | The app embeds nothing and is framed by nothing (no `iframe`, `embed` or `object` in `clients/`).                                                                                                                                                                     |
| `Referrer-Policy`                    | `strict-origin-when-cross-origin`                  |                                                                                                                                                                                                                                                                        |
| `Permissions-Policy`                 | `camera=(self), microphone=(self), geolocation=()` | Chosen from the client: `getUserMedia({audio, video})` for calls (`modules/calls/services/rtc.ts`) needs camera and microphone; there is no `getDisplayMedia` (no screen share), no Notification API and no geolocation.                                              |
| `Content-Security-Policy-Report-Only` | `local.csp_report_only` in `live/dev/edge.tf`      | **Report-only: blocks nothing.**                                                                                                                                                                                                                                       |

No `Cross-Origin-Opener-Policy`: `same-origin` severs `window.opener`, which breaks Google sign-in.

CSP `connect-src`, and where each entry comes from: `'self'` (the `/api/v1` calls), the Supabase
`https` and `wss` host (the sign-in call, read from the SSM `supabase-url`),
`*.execute-api.<region>.amazonaws.com` over `https` and `wss` (HTTP API and chat WebSocket),
`https://*.cloudfront.net` (signed media and avatar URLs are built on the distribution's
`cloudfront.net` name, so they are cross-origin from `chat.phufamily.com`; also in `img-src` and
`media-src`) and the media bucket (the presigned POST goes to S3). The two wildcards exist because
naming the exact ids is a Terraform dependency cycle (the WebSocket API and the media URLs depend on
the distribution). `script-src` allows one inline script by hash (the theme bootstrap in
`index.html`, identical in both SPAs; changing it changes the hash). There is no report endpoint:
violations show only in the browser console. **Enforce nothing until a pass through sign-in, a
message, an upload, a media view and a call is clean.**

Tested after apply (2026-11-19):

| Check                                                                                                          | Result                                                                                                                 |
| -------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| `curl -I` on `chat.phufamily.com`, `admin.chat.phufamily.com`, `/api/v1/*`, the media distribution `/uploads/*` | all six headers present on each                                                                                        |
| Headless Chromium on both sign-in pages                                                                        | 200, renders, zero console messages                                                                                    |
| Headless Chromium: email sign-in as the dev test user, land on the chat list                                   | works; WebSocket to `execute-api` opened; **zero CSP report-only violations**, zero errors                             |
| Unsigned `/uploads/*`                                                                                          | still 403                                                                                                              |

Not tested: a real call (camera and microphone prompts), an upload through the UI, the Android shell
(the packaged app serves its own assets from `https://localhost`, so these headers do not reach it).

**Rollback:** remove `response_headers_policy_id` from the behaviours (or the policy) and apply.

## C. Free guardrails

### Cost budget — applied

`aws_budgets_budget.monthly` (`live/dev/budget.tf`): **$5 a month, whole account, no actions** (a budget
without actions is free). Two notifications: **actual spend over 80 % ($4)** and **forecast over 100 %**.
They go to the existing `ott-alerts-dev` SNS topic, which already has the confirmed e-mail
subscription, so no address is written in git (see `alerts.tf`). The topic policy gained a
`budgets.amazonaws.com` publish statement; the topic is **not** encrypted, so nothing else changes
there. Plan was 1 add, 1 change, 0 destroy; read back with `aws budgets describe-budgets`.

It covers the whole account (it is shared; a `Project`-tag filter needs the tag activated as a cost
allocation tag in the billing console, which Terraform cannot do). Month to date on 2026-11-19 the
account had spent $0.92, so $5 is a tripwire, not a limit that stops anything.
**Not tested:** an actual notification arriving (it only fires at $4 or on a forecast above $5).

### Neon usage — how to read it (nothing created)

Free plan, nine projects since D-184 (chat, analytics, notification, ai, identity's `ott-dev`, and the four DR projects).

- **Console:** console.neon.tech, the organisation, Billing, Usage (compute hours, storage, transfer
  against the plan), and per project, Monitoring.
- **API**, with the key in SSM `/ott-chat/dev/neon-api-key` (read it with `aws ssm get-parameter
  --with-decryption`; never paste it into a shell history): `GET https://console.neon.tech/api/v2/projects/{id}`
  returns, for the current period, `compute_time_seconds` (CU-seconds, divide by 3600 for CU-hours),
  `active_time_seconds`, `data_transfer_bytes`, `written_data_bytes` and `consumption_period_start`.
  On 2026-11-19 `ott-chat-dev` showed 3.31 CU-h and `ott-analytics-dev` 1.61 CU-h (the plan
  allowance is in the console, and the numbers differ between sources; trust the console).
  `GET /consumption_history/projects` answers 403: it is a Scale-plan feature.
- **Alarms: none created.** Neon has no alarm API on Free that CloudWatch could read, and a custom
  poller would be a new Lambda to keep. The Neon console offers usage notifications; turn those on by
  hand, they are free and alert only. A per-project `quota` (suspends the compute at a limit) was not
  tried: whether Free accepts it is unproven, and a suspended database is an outage.

### Uptime — external, free (nothing created)

No CloudWatch Synthetics (a canary every 5 minutes is about 8,600 runs a month, roughly $10) and no
Route 53 health check. Use an external free monitor (UptimeRobot's free plan is the usual choice;
check its current limits when signing up) with two HTTPS checks and e-mail to the same person who is
on `ott-alerts-dev`:

1. `https://chat.phufamily.com/` — expect 200 (CloudFront and the web bucket).
2. `https://chat.phufamily.com/api/v1/me` — expect **401** with the keyword `missing bearer token`
   (CloudFront, API Gateway and the identity Lambda are all up; it fails before touching the database,
   so it does not wake Neon). There is no `/health` endpoint, on purpose.

**Not done:** creating the account, which is the owner's. Keep the interval at 5 minutes or more.

## D. SNS encryption for the events topic

`ott-events-dev-topic` now has `kms_master_key_id = "alias/aws/sns"` (`modules/event-bus`). The AWS-managed
key is free. **Only this topic.** The alerts topic (`ott-alerts-dev`) stays unencrypted: CloudWatch
alarms cannot publish to a topic that uses `aws/sns` (its key policy cannot be edited), and the same is
true of EventBridge and S3 notifications.

Inventory before applying (terraform and the live topic):

| Question                | Answer                                                                                                                                                                                                                       |
| ----------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Publishers              | Lambdas through their IAM role (`events_publish` in `event-bus.tf`): the identity and chat outbox relays, chat and identity entrypoints. Plus a person running `aws sns publish` (the statistics smoke). Nothing else.        |
| EventBridge, S3, alarms | None. The topic has only the default policy (`AWS:SourceOwner` = this account); no `aws_cloudwatch_event_*`, no `aws_s3_bucket_notification`; the DLQ alarms act on the alerts topic.                                         |
| Subscriptions           | Seven, all SQS (moderation, analytics, identity, realtime, chat, media, notification), all `raw_message_delivery`, every queue on SSE-SQS (no customer key), so SNS delivery needs no key grant.                              |
| Publisher IAM           | No `kms:*` needed: the AWS-managed key's policy allows principals of this account that may use SNS.                                                                                                                          |

Verdict GO. Applied with `-target=module.event_bus.aws_sns_topic.this` (1 in-place change). A full plan at
that moment also showed the API Gateway `$default` stage throttle changing from 200/100 (deployed) to 100/50
(`main` then); another session was raising that limit (#239, #240) and had applied it by hand. It was not
this change's, so it was left alone.

Tested after apply (2026-11-19), a real message end to end: signed in as two dev users in headless
Chromium, one sent a message (HTTP, chat Lambda, outbox, SNS topic, SQS, realtime consumer, WebSocket) and
the other's open page showed it with no reload. Before the change the same script passed too. CloudWatch
over the window: `NumberOfNotificationsDelivered` = 14 for 2 publishes (7 queues each),
`NumberOfNotificationsFailed` = 0, all seven DLQs empty.

Not run: a message that triggers each of the other six consumers' own work in isolation (their SQS
delivery is proven by the delivered count; their handlers did not change).

**Rollback:** `kms_master_key_id = ""` in `modules/event-bus/main.tf` and apply.

## E. Database TLS: verify the certificate (`DB_TLS`)

**What the driver does today** (read in `platform/node_modules/postgres/src/connection.js`, postgres.js 3.4.9):
`ssl: 'require'`, which is what `?sslmode=require` in a URL becomes, sets `rejectUnauthorized: false`. The
link is encrypted but **nobody checks who is at the other end**. An `ssl` object is merged onto the options of
`tls.connect`, so `{ rejectUnauthorized: true }` checks the chain against Node's trust store and the host
name against the certificate. An explicit `ssl` option wins over `sslmode` in the URL, so no URL changes.

**The switch:** `DB_TLS=require` (default, and any unknown value) changes nothing anywhere.
`DB_TLS=verify` sets `ssl: { rejectUnauthorized: true }` **for Neon hosts only** (`*.neon.tech`), where the
certificate is Let's Encrypt (public ISRG Root X1, already in Node's store): no CA file to ship or rotate.
Code: `tlsOptions` in `platform/src/postgres/pool-options.ts`, used by `client.ts`; unit-tested (default,
unknown values, pooler and direct Neon hosts, Supabase, look-alike hosts, bad URL).

**Per-endpoint test** (2026-11-19, `select 1` from a laptop with verification on, then with `require` as the
control; the URLs were read from SSM in-process and never printed):

| Endpoint                                                        | `verify`                                    | `require` |
| --------------------------------------------------------------- | ------------------------------------------- | --------- |
| Neon `ott-chat-dev`, **pooler**                                 | PASS                                        | PASS      |
| Neon `ott-chat-dev`, **direct**                                 | PASS                                        | PASS      |
| Neon `ott-analytics-dev`, **pooler**                            | PASS                                        | PASS      |
| Neon `ott-analytics-dev`, **direct**                            | PASS                                        | PASS      |
| Supabase pooler as configured (`:6543`)                         | **FAIL** `SELF_SIGNED_CERT_IN_CHAIN`        | PASS      |
| Supabase pooler, same host on `:5432`                           | **FAIL** `SELF_SIGNED_CERT_IN_CHAIN`        | PASS      |

The Supabase failure also proves the check is real (it would pass silently if `rejectUnauthorized` were
still false). Supabase's pooler chains to a per-project CA that is not in Node's store; verifying it needs that
CA from the dashboard (Database, SSL Configuration) bundled into every function and refreshed on rotation, and
a test of each endpoint. **Not done; Supabase stays on `require`.** The Neon DR projects (Sydney) were not
tested, to keep them idle (`docs/ops/disaster-recovery.md`); they are the same provider and certificate
authority, but test them before a failover relies on `verify`.

**Enabled** in `live/dev/neon.tf` (`service_database_environment`): `DB_TLS = "verify"` for **chat** and
**analytics**, which reaches six functions (chat http, ws, outbox, sqs; analytics http, sqs). Identity and
the other Supabase-backed functions get nothing. Plan: 6 in-place environment updates, nothing else. Because
a Terraform change to a function's environment does not reach the `live` alias, all six were redeployed with
`scripts/deploy-service.sh <service> dev <entrypoint> --no-smoke --no-wait` (the smoke scripts need a `.env`
that this agent was not permitted to copy; the check below replaced them).

Tested after the deploys:

| Check                                                                                              | Result                                       |
| -------------------------------------------------------------------------------------------------- | -------------------------------------------- |
| `aws lambda get-function-configuration --qualifier <live version>`                                 | `DB_TLS=verify` on the alias's version       |
| Message sent by one dev user in a browser appears on another's open page, no reload (chat http, outbox, SNS, SQS, realtime, WebSocket) | works, three runs                            |
| `GET /api/v1/conversations` (chat database) and `GET /api/v1/analytics/me` (analytics database)    | 200 and 200                                  |
| Logs of all six functions over 25 minutes (`CERT_`, `self-signed`, `ALTNAME`, `ERR_TLS`, timeouts, error level) | none                                         |
| The six `-errors` alarms                                                                           | OK                                           |

Not tested: an alarm-watch window (skipped with `--no-wait`); the admin-only analytics figures (the dev test
user is not an admin there).

**Rollback:** set `DB_TLS = "require"` (or delete it) in `neon.tf`, apply, and redeploy the six functions. No
code change is needed.
