# OTT Chat Terraform infrastructure

This directory is the **Terraform root for the dev environment**. Run the
commands below from `terraform/`. The root `main.tf` calls the
modules in `modules/` to create AWS infrastructure. `bootstrap/` is a small,
separate Terraform root used to create the S3 bucket that holds the main root's
state.

Terraform manages infrastructure. Lambda code and the web application are
deployed separately. This root does not create Supabase PostgreSQL or Auth.

## Directory layout

| Path | Purpose |
| --- | --- |
| `bootstrap/` | Creates the S3 state bucket `ott-tfstate-810412312423` |
| `modules/` | HTTP API, Lambda service, WebSocket, event bus, frontend, and media modules |
| `main.tf` | Connects the modules and shared resources |
| `versions.tf` | Terraform/provider versions, AWS account guard, and S3 backend |
| `variable.tf`, `terraform.tfvars` | Non-secret values for dev |
| `output.tf` | URLs, bucket names, distribution IDs, and ARNs |

Terraform does **not** automatically read `terraform.tfvars` files inside
child modules. Those files are examples; `main.tf` passes the actual module
values. Do not put passwords, tokens, or private keys in any `tfvars` file.

## Where is Terraform state stored?

State records which AWS resources Terraform manages. There are two separate
state files:

1. `bootstrap/` uses **local state** to create the S3 bucket. The bucket does
   not exist before this step, so it cannot store the state of its own creation.
   Keep this local state safe and out of Git.
2. The main root uses the **S3 backend** declared in `versions.tf`:

   | Setting | Value |
   | --- | --- |
   | Bucket | `ott-tfstate-810412312423` |
   | Key (object path in the bucket) | `overview/dev/terraform.tfstate` |
   | Region | `ap-southeast-1` |
| Concurrent-run lock | S3 lockfile (`use_lockfile = true`) |

The previous root used `dev/terraform.tfstate`. Moving Terraform files does
not move state: inspect both state keys and the plan before any apply. This
root also uses different resource addresses, so existing resources may need
state moves or imports.

Once the bucket exists, `terraform init` connects the main root to this
backend. Terraform then reads and writes its state in S3 automatically. **Do
not upload the state manually with `aws s3 cp`.** The state object may not
appear immediately after `init`; Terraform writes it when it creates or
imports resources.

The bucket blocks public access, uses encryption and versioning, and denies
plain HTTP. State can contain secret values read from SSM, so restrict access
to the bucket.

## First-time setup

You need Terraform **1.10 or newer**, the AWS CLI, and access to AWS account
`810412312423`. The example profile is documented in
[`docs/ops/aws-account.md`](../docs/ops/aws-account.md).

**1. Check the AWS account.**

```bash
export AWS_PROFILE=workflow-agent-810
aws sts get-caller-identity
```

The returned `Account` must be `810412312423`. The AWS provider also
rejects another account, but check before creating anything.

**2. Create the state bucket if it does not already exist.**

```bash
terraform -chdir=bootstrap init
terraform -chdir=bootstrap plan
terraform -chdir=bootstrap apply
```

Read the full plan before confirming `apply`. If the bucket already exists,
do not apply a plan that tries to create it again. Check who manages the bucket;
import it into `bootstrap/` only if this root will manage it. Preserve the
local `bootstrap/` state so Terraform can manage the bucket later.

**3. Prepare secrets in SSM Parameter Store.**

The main root needs these parameters under `/ott-chat/dev/`:

- `database-url`
- `supabase-url`
- `supabase-jwt-secret`
- `origin-verify-header`
- `service-token`
- `media-signing-public-key`
- `media-signing-private-key`

See [`docs/ops/media-signing-key.md`](../docs/ops/media-signing-key.md) for
the media signing keys. `origin-verify-header` and `service-token` must be
different random values. Do not commit these values or put them in `tfvars`.

**4. Connect the main root to S3 and review the plan.**

```bash
terraform init
terraform fmt -recursive -check
terraform validate
terraform plan
```

`init` downloads the required providers and modules and configures the
backend. `plan` needs access to AWS, the state bucket, and the SSM parameters
from step 3. Read every planned addition, change, and deletion before running
`terraform apply` yourself. CI does not apply infrastructure changes.

## If AWS resources already exist

Terraform only knows about resources recorded in **this root's state**. If AWS
already has resources with the same names but they are absent from this state,
`plan` may propose creating duplicates and `apply` may fail with a name
conflict. Check the state and plan first:

```bash
terraform state list
terraform plan
```

To manage existing resources, import each one at its correct Terraform
resource address, then review the plan again. Do not use `terraform apply` as
a substitute for importing resources. Changing the backend key does not move
resources into a new state.

## Outputs and environments

After creating the infrastructure, run `terraform output` to see the web
bucket, CloudFront distribution ID and domain, WebSocket URL, SNS event topic
ARN, and HTTP API endpoint.

`terraform.tfvars` and the backend key currently describe **dev**. Do not
change only `environment = "prod"` while keeping the
`overview/dev/terraform.tfstate` key: that would mix environments in one
state. Another environment needs its own backend key and SSM path.
