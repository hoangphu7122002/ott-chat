# Hardening batch (dev) — what is done, what was tested

Security hardening that costs ~$0 and changes no behaviour a user sees. Dev is the only
environment (D-141). Each item is one small PR, applied by hand with `terraform apply`
(D-70), verified, then merged. Status is **DONE** only when the test column was run.

| Item | Status | PR |
|---|---|---|
| A. S3 refuses plain HTTP (web, admin, media; backup already did) | DONE | this file's first PR |
| TLS 1.2 minimum on CloudFront | DONE (already) | none needed |
| B. CloudFront response headers policy | NOT DONE | |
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
