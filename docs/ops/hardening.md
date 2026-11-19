# Hardening batch (dev) — what is done, what was tested

Security hardening that costs ~$0 and changes no behaviour a user sees. Dev is the only
environment (D-141). Each item is one small PR, applied by hand with `terraform apply`
(D-70), verified, then merged. Status is **DONE** only when the test column was run.

| Item | Status | PR |
|---|---|---|
| A. S3 refuses plain HTTP (web, admin, media; backup already did) | DONE | #234 |
| TLS 1.2 minimum on CloudFront | DONE (already) | none needed |
| B. CloudFront response headers policy (both distributions) | DONE | this PR |
| C. Budget + Neon usage + uptime monitor | NOT DONE | |
| D. SNS encryption for the events topic | NOT DONE | |
| E. DB TLS verify (`DB_TLS`) | NOT DONE | |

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
