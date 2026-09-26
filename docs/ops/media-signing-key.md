# The media signing key — generate once, rotate by repeating

Release #6 (D-50, D-117). CloudFront's `/media/*` behaviour only serves a
request that carries a valid signature from this key pair. Terraform builds
the `aws_cloudfront_public_key` + `aws_cloudfront_key_group` resources from
the public half; it never generates the pair itself (AGENTS rule 4 — a
`tls_private_key` resource would put the private half in state as something
Terraform authored, rather than merely relayed).

**A human does this, out of band, the same way the Supabase secrets in
`scripts/put-secrets.sh` already are.** Neither the CI identity nor an
unattended Task may run it — not because the commands are dangerous, but
because AGENTS rule 4 keeps every secret's *origin* a human action, and this
is the first one where "origin" means "generated," not just "typed in."

## 1. Generate the RSA key pair

CloudFront requires RSA, 2048–4096 bits (this project uses 2048 — plenty for
a URL signature, and the smallest that keeps the PEM easy to move around).

```bash
openssl genrsa -out media-signing-private.pem 2048
openssl rsa -in media-signing-private.pem -pubout -out media-signing-public.pem
```

Two files. Treat `media-signing-private.pem` like any other credential —
delete it from disk once it is in SSM, and never commit either file.

## 2. Write both halves to SSM

Same account, same region, same prefix as every other secret
(`docs/ops/aws-account.md`):

```bash
export AWS_PROFILE=workflow-agent-810
export AWS_REGION=ap-southeast-1

aws ssm put-parameter \
  --name /ott-chat/dev/media-signing-public-key \
  --type String \
  --value "$(cat media-signing-public.pem)"

aws ssm put-parameter \
  --name /ott-chat/dev/media-signing-private-key \
  --type SecureString \
  --value "$(cat media-signing-private.pem)"
```

The public half is a `String`, not a `SecureString` — it is not secret, and
Terraform's plan output would otherwise mark the whole
`aws_cloudfront_public_key` resource as sensitive for no reason. The private
half is `SecureString`, matching `database-url`, `supabase-jwt-secret` and
every other value already under `/ott-chat/dev/`.

**`terraform plan` cannot fully resolve until both parameters exist** —
`terraform/live/dev/ssm.tf` reads them with
`data "aws_ssm_parameter"`, and a data source is evaluated at plan time, not
apply time. This is the same bootstrapping order every other SSM-backed
value in this project already requires (D-55, AGENTS rule 4); it is not specific to media.

## 3. Apply

Plan-only is this ticket's own rule (D-70) — a human reads the plan and runs
`terraform apply` by hand, same as every other environment change here.

## Rotating

Generate a new pair (step 1), overwrite both parameters (step 2, both calls
already use `--overwrite` implicitly via `put-parameter` on an existing
name — add `--overwrite` explicitly if the CLI complains), and re-apply.
`aws_cloudfront_key_group` can hold more than one public key at once, so a
URL signed against the *old* key stays valid until it expires rather than
403ing the moment the new key lands — remove the old
`aws_cloudfront_public_key` resource only after you are sure nothing signed
against it is still outstanding (at most `MEDIA_URL_TTL_SECONDS.view`, 2
hours, per `services/chat/contract/api/media.ts`).
