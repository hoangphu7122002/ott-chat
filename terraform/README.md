# OTT Chat Terraform infrastructure

## Cloud architecture diagram

![OTT Chat AWS cloud architecture](draw.png)

[Edit the source diagram](draw.drawio). Both environments instantiate the same
stack. The diagram uses AWS service icons and shows Supabase and clients outside
the AWS account boundary.

`live/dev` and `live/prod` are separate Terraform roots. Both call the same
`modules/stack` module, so a resource or route change is declared once. Terraform
provisions infrastructure; `scripts/deploy-service.sh` and `scripts/deploy-web.sh`
ship application code separately. Supabase PostgreSQL and Auth are not created here.

| Path | Purpose |
| --- | --- |
| `bootstrap/` | Creates `ott-tfstate-810412312423` using local state |
| `config/general/` | Resource-free account, region, project, and name prefix values |
| `modules/stack/` | Shared environment wiring, IAM, routes, and outputs |
| `modules/{service,http-api,websocket-api,event-bus,frontend,media}/` | AWS resource modules |
| `live/dev/` | Dev root and its own backend key |
| `live/prod/` | Prod root with its own state key |
| `put-secrets.sh`, `.env.example` | Human-run SSM setup and its input template |

The stack declares eight Lambda functions: three HTTP entrypoints (`identity`,
`chat`, `analytics`), one WebSocket entrypoint (`chat-ws`), and four SQS consumers
(`notification`, `analytics`, `moderation`, `realtime`). Media HTTP routes run in
`chat`. Both environments use the same topology and differ by the root's fixed
environment name, resource suffix, SSM path, tags, and backend key.

## Review notes (2026-10-01)

- The source of truth for the diagram is `modules/stack/main.tf` and its six
  resource modules. `docs/architecture.md` and the root README still describe
  nine functions and a maintenance job; the current Terraform stack declares
  eight functions and no EventBridge maintenance schedule. The architecture
  document also puts message sends on WebSocket; the deployed `chat-ws`
  entrypoint handles connection lifecycle, heartbeat, and typing, while HTTP
  chat publishes message events.
- Some deployment callers still use the old `terraform/` root. In particular,
  `scripts/deploy-web.sh`, several smoke scripts, and the PR workflow's plan
  step run `terraform -chdir=terraform`; the configured roots are now
  `terraform/live/dev` and `terraform/live/prod`. Update those callers before
  relying on their outputs or CI Terraform plan.
- The four DLQ depth alarms are provisioned, but `alarm_actions` defaults to an
  empty list and the stack does not override it. They have no notification
  destination until one is configured.
- Terraform reads sensitive SSM values during planning and injects them into
  Lambda configuration, so the encrypted state bucket contains those values.
  The bucket's access controls protect state; this is a deliberate exposure
  described in the infrastructure skill.

## State and account guard

Both roots use the S3 bucket `ott-tfstate-810412312423` in `ap-southeast-1`
with encryption and S3 lockfiles. Dev uses `dev/terraform.tfstate`; prod uses
`prod/terraform.tfstate`. These are separate destinations for state when each
environment is first applied. No existing Terraform state is being migrated.
The AWS provider accepts only account `810412312423`; resource names begin with
`ott-`. Backend values are literal because Terraform initializes the backend
before evaluating modules.

`bootstrap/` uses local state to create the bucket. Keep its state safe and out
of Git. The bucket blocks public access, uses encryption and versioning, and
denies plain HTTP. Main state can include SSM secret values; restrict access to
the bucket. Never commit state or put secrets in `tfvars`.

## 1. Check the account and create the state bucket

Use Terraform 1.10 or newer, AWS CLI, OpenSSL, and credentials for account
`810412312423` in region `ap-southeast-1`. `workflow-agent-810` is the profile
documented in [`docs/ops/aws-account.md`](../docs/ops/aws-account.md). Run the
examples from the repository root:

```bash
export AWS_PROFILE=workflow-agent-810
aws sts get-caller-identity
terraform -chdir=terraform/bootstrap init
terraform -chdir=terraform/bootstrap plan
```

Confirm that the account is `810412312423`. Apply `bootstrap/` by hand only if
the bucket does not already exist. If it exists but is not in this root's state,
inspect its owner and import it into `bootstrap/` before applying. A human
reviews and applies the bootstrap plan; this repository does not apply it
automatically. The main roots cannot initialize their S3 backend until the
bucket exists.

## 2. Prepare one environment's SSM inputs

`modules/stack/main.tf` reads seven SSM parameters during `plan`. The web
deployment workflow reads one more, `supabase-anon-key`. Run
[`put-secrets.sh`](put-secrets.sh) to write all eight under `/ott-chat/dev/` or
`/ott-chat/prod/`:

| SSM suffix | Type | Input in `terraform/.env.<env>` | Used by |
| --- | --- | --- | --- |
| `database-url` | SecureString | `DATABASE_URL` | Lambda PostgreSQL clients |
| `supabase-url` | String | `SUPABASE_URL` | JWT issuer and web build |
| `supabase-jwt-secret` | SecureString | `SUPABASE_JWT_SECRET` | JWT verification |
| `supabase-anon-key` | String | `SUPABASE_ANON_KEY` | Web build workflow |
| `origin-verify-header` | SecureString | `ORIGIN_VERIFY_HEADER` | CloudFront and HTTP Lambdas |
| `service-token` | SecureString | `SERVICE_TOKEN` | Moderation-to-chat call |
| `media-signing-public-key` | String | `MEDIA_SIGNING_PUBLIC_KEY_FILE` | CloudFront trusted key group |
| `media-signing-private-key` | SecureString | `MEDIA_SIGNING_PRIVATE_KEY_FILE` | Chat signed viewing URLs |

The last two inputs are **paths to PEM files**, not their contents. The script
checks that they are a matching pair, reads their PEM text, and writes that
text to SSM. Terraform base64-encodes the private PEM when injecting it into
the chat Lambda's `MEDIA_CF_PRIVATE_KEY_B64` environment variable. Do not put a
base64 value into `media-signing-private-key`.

For dev, copy the template and fill it with values from the dev Supabase
project and a new key pair:

```bash
cp terraform/.env.example terraform/.env.dev
key_dir=$(mktemp -d)
openssl genrsa -out "$key_dir/media-private.pem" 2048
openssl pkey -in "$key_dir/media-private.pem" -pubout -out "$key_dir/media-public.pem"
printf 'PEM files: %s\n' "$key_dir"
openssl rand -hex 32  # paste this as ORIGIN_VERIFY_HEADER
openssl rand -hex 32  # paste a different value as SERVICE_TOKEN
```

Edit `terraform/.env.dev`: set the six text values and the absolute paths of
the two PEM files. Quote values with shell metacharacters, because the file is
sourced as Bash. The `DATABASE_URL` must be the hosted project's connection
string, with the connection settings required by the application. `SUPABASE_URL`,
`SUPABASE_JWT_SECRET`, and `SUPABASE_ANON_KEY` must belong to that same project.
`ORIGIN_VERIFY_HEADER` and `SERVICE_TOKEN` must be different. For prod, create
`terraform/.env.prod` with prod values and a separate key pair.

Both `.env.dev` and `.env.prod` are gitignored. Keep them local and remove them
and the PEM files when they are no longer needed; SSM is the durable source of
truth. The script prints parameter names, never values. It requires an explicit
AWS profile, verifies the account number, and pins the region before writing:

```bash
AWS_PROFILE=workflow-agent-810 terraform/put-secrets.sh dev
```

The default mode **creates only**: it checks all eight names and stops before
writing if any already exists. `--overwrite` is an
explicit choice for an intentional update of **all eight** input values:

```bash
AWS_PROFILE=workflow-agent-810 terraform/put-secrets.sh dev --overwrite
```

If a write fails partway through, inspect which names exist before retrying.
Overwriting the origin header, service token, or media key can require a code
redeploy or key rotation sequence. The seven Terraform data sources need to
find their parameters before `plan`; `terraform init` and `validate` do not
create them. The private PEM is sensitive, but its value also enters Terraform
state through the SSM data source and the Lambda configuration. Restrict access
to the state bucket accordingly.

## 3. Initialize and plan dev

```bash
terraform fmt -recursive -check terraform
terraform -chdir=terraform/live/dev init
terraform -chdir=terraform/live/dev validate
terraform -chdir=terraform/live/dev plan
```

Read the entire plan before applying. With no previous state, it should propose
creating the dev resources under `module.stack`. If resource names already
exist in AWS, investigate ownership before applying; an empty state cannot
manage them automatically. After an apply, inspect outputs with:

```bash
terraform -chdir=terraform/live/dev output
```

Outputs keep the names used by the repo's scripts, but callers must change
`-chdir=terraform` to `-chdir=terraform/live/dev`. Those callers remain outside
this directory and have not been changed here.

## 4. Plan prod separately

`live/prod` is a complete root, but adding files does not deploy it. Prepare
`/ott-chat/prod/` parameters before planning. Its backend key is separate from
dev's.

```bash
terraform fmt -recursive -check terraform
terraform -chdir=terraform/live/prod init
terraform -chdir=terraform/live/prod validate
terraform -chdir=terraform/live/prod plan
```

Do not copy dev state into prod or change only an environment suffix while
keeping the dev backend key. A human reviews and applies infrastructure plans;
CI does not apply Terraform.

## Ownership and common failures

- Terraform creates Lambda functions with placeholder zips and `live` aliases;
  service deploy scripts publish the application bundles and move those aliases.
  Applying infrastructure alone does not deploy working application code.
- `ParameterNotFound` during a plan means the requested environment's SSM
  prefix is incomplete. Check `terraform/.env.<env>` and rerun `put-secrets.sh`
  only for the intended account and environment.
- `NoSuchBucket` during `init` means bootstrap has not created the state bucket
  in account `810412312423`, or the selected AWS profile points elsewhere.
- A plan proposing to replace or destroy infrastructure needs investigation
  before apply. No deployment or state changes occur merely from editing these
  files.
