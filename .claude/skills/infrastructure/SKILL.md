---
name: infrastructure
description: Change AWS infrastructure — the terraform layout, the config layer, how services are declared, and what may never be created. Use before writing or applying any Terraform.
---

# Infrastructure

Terraform manages **infrastructure only** (D-70). Function code is shipped by
`scripts/deploy-service.sh` — see [deploying](../deploying/SKILL.md).

## Layout

```
terraform/
├─ bootstrap/     state bucket, GitHub OIDC provider and CI role, Actions variables.
│                 Applied by hand, once, by an admin — it cannot be backed by the
│                 bucket it creates.
├─ config/        values, not resources. Modules that create nothing.
│   ├─ general/     project name, resource prefix
│   ├─ aws/         account, region, SSM prefix, per environment
│   └─ github/      org and repo — names only, no GitHub provider
├─ modules/       what this project builds: service · http-api · frontend
└─ live/
    └─ dev/       the environment. One root, one state key.
```

Modelled on `service-poc/terraform`.

### Why a config layer

In a shared AWS account the failure mode is an unprefixed or wrong-region
resource (AGENTS.md rule 18), and a literal typed into fifteen files is fifteen
chances to get one wrong. `live/` contains **no** account id, region or project
name — it asks `config/` for all three.

**`config/` modules have no `resource` blocks.** One that grows a resource has
stopped being configuration.

## Adding a service to an environment

`live/dev/services.tf` declares every Lambda in one `for_each`, because what
differs between them is two things — what they are called, and which paths they
own:

```hcl
locals {
  services = {
    identity = {
      route_keys     = ["ANY /api/v1/me", "ANY /api/v1/users",
                        "ANY /api/v1/contacts", "ANY /api/v1/contacts/{proxy+}"]
      needs_supabase = true
    }
  }
}
```

**Route keys are a service's top-level nouns, never its individual routes.** Its
`routes.ts` is the one definition of what it serves; repeating each route here
would be a second one, free to drift, and nothing would notice until a request
404'd in production. Adding a route under a listed noun needs no Terraform
change — adding a noun does, and that is a boundary change worth seeing in a diff.

**One exception, and it is deliberate (D-148).** API Gateway throttles per route
key, and an `ANY` route cannot be throttled harder for one method. The few routes
that cost something or reach another person — send message, create group, friend
request, the upload-URL routes — are therefore also listed as exact
`METHOD /path` keys, beside the nouns, with their limits in
`terraform/config/limits` (`edge.routes`). `modules/http-api` refuses a throttle
for a key no service declared, so the two lists cannot drift.

`needs_supabase` decides whether a function is handed a connection string, so one
that never needed it cannot leak one.

## Running it

```bash
export AWS_PROFILE=workflow-agent-810           # docs/ops/aws-account.md
terraform -chdir=terraform/live/dev init -backend-config=backend.hcl
terraform -chdir=terraform/live/dev plan
terraform -chdir=terraform/live/dev apply
```

`bootstrap` also needs a GitHub token, borrowed from your own session for the
length of one apply — not stored anywhere:

```bash
GITHUB_TOKEN=$(gh auth token) AWS_PROFILE=workflow-agent-810 \
  terraform -chdir=terraform/bootstrap apply
```

## Keeping the door to ECS open

Compute is an **entrypoint** decision here, not an architecture one, and it is
worth keeping that true.

`tools/dev-server` already runs identity and chat over Express with **no AWS at
all** — the same `handleRequest`, the same route tables, the same repositories.
That is not a toy: it is the ECS prototype, and it is exercised every day. **The
day it stops working is the day the door closes quietly.**

What makes the move cheap, and what each costs:

| | Effort to move | Why |
|---|---|---|
| domain, application, inbound adapters | **none** | They cannot name a cloud vendor — rule 6 refuses it |
| repositories | none | They take the client as an argument |
| HTTP entrypoint | small | `lambda.ts` becomes `server.ts`; dev-server is already that |
| connection pool | small | Lambda forces `max: 1` and `prepare: false` (Supavisor transaction mode). A container may use a real pool and session mode — faster, and a line to remember |
| SQS consumers | medium | The handler ports; the event-source mapping becomes a poll loop |
| **WebSocket** | **large** | API Gateway holds the connection for you. A container holds it in-process, so a message for a user connected to *another* container needs cross-instance routing — a new component, and a new failure mode when a container dies holding sockets. `ConnectionPoster` is a port, so the code changes in one file; the infrastructure does not |
| infrastructure | medium | Fargate needs a VPC. D-164 allows exactly one: public subnets, an IGW, free gateway endpoints, **no NAT**. It is built (`terraform/modules/ecs-api`) and switched off: `desired_count = 0`, every route on Lambda |

**Rule 6 is what measures this.** `@aws-sdk` may appear only in `entrypoints/`
and `adapters/outbound/`; an import into a use case fails `make ci` rather than
being discovered years later.

## Never create

From AGENTS.md rule 1, amended by D-164:

> **No NAT Gateway, no ALB/NLB, no interface VPC endpoint, no second VPC.**

**One VPC is allowed:** the ECS experiment's (`terraform/modules/ecs-api`), with
**public subnets only**, an internet gateway and the free **gateway** endpoints
(S3, DynamoDB). A public subnet needs no NAT: the task has its own public IP,
inbound 8080 is open to the API Gateway VPC Link's security group and nothing
else, and Supabase, Neon, Cognito and SNS are reached over TLS. A private subnet
would force the NAT Gateway at $43/month, which is the thing the rule exists to
prevent. Security for the rest is IAM + JWT, in seven layers (D-43).

Before adding anything to that VPC, ask whether it bills while idle. A public IPv4
costs $0.005/hour **only while a task holds it**, so the service defaults to
`desired_count = 0`; keep it that way unless you are measuring.

Other hard rules: Terraform only, no SAM/CDK/CloudFormation · never commit
tfstate · **secrets only in SSM**, never a `.tfvars`, never a GitHub secret ·
prefix everything `ott-`.

## Secrets

Written out of band by `scripts/put-secrets.sh`, which reads `.env` so nothing
lands in a shell history. Terraform reads them back with
`data "aws_ssm_parameter"` — a data source is read-only, so Terraform can hand a
value to a Lambda without being the thing that knows it first.

⚠️ The value **does** land in Terraform state, which is why the bucket is
private, versioned and encrypted. Reading SSM inside the handler at cold start
would remove even that; it is a code change, and this note exists so the
trade-off stays a decision rather than an oversight.

## What CI may do

CI can ship a Lambda zip, a web bundle and an invalidation, scoped to `ott-*` and
this project's SSM tree. **It cannot apply Terraform.** Creating or destroying
infrastructure is a human action with an admin identity:

> A bad apply costs the environment. A bad code deploy costs one alias, rolled
> back in one call.

That is D-70 expressed as permissions rather than as a convention — a convention
is a thing people follow until a Friday.

## Adding a kind of resource this project has never used

Release #4 needs DynamoDB and an API Gateway WebSocket. #5 needs SNS and SQS. #6
needs S3 for media. Each is the first of its kind here, and the first of a kind
is where a shared account gets damaged.

Work in this order. It is short, and each step exists because skipping it has a
specific cost.

**1. Check it against rule 1 before anything else.**

> No NAT Gateway, no ALB, no VPC, no VPC endpoint.

If the resource you are about to add *needs* a VPC to be reachable, stop: that is
an architecture change, not an infrastructure change, and it costs $43/month
before it does anything. Every service this design uses is reachable over the
public internet with IAM and a token.

**2. Find out what it costs, and write the number down.** This account is past
its 12-month free tier, and two of the allowances that ran out — S3 and API
Gateway — are ones this project uses. "Free tier" is not a thing to assume from
memory; check the page and put the figure in the decision.

**3. Decide whether it is a module.** A new `modules/<thing>/` is worth it when a
second environment or a second service will declare one. A single DynamoDB table
that only chat uses starts in `live/dev/` and moves to `modules/` when something
else wants one. Premature modules are harder to remove than late ones.

**4. Name it through `config/`.** No literal account id, region or project name
in `live/`. The prefix is `ott-` (rule 18) and it comes from
`module.config_general.resource_prefix` — a shared account is exactly where an
unprefixed name collides with something that is not yours.

**5. Tag it.** `provider "aws"`'s `default_tags` already applies
`local.common_tags` to everything this root creates, so the bill stays readable.
Do not hand-tag; if something is untagged, the provider block is the bug.

**6. Give the service only what it needs.** `modules/service` builds one IAM role
per function (D-43, layer 6). A new permission goes on the function that uses it,
scoped to the resource it uses — never `Resource: "*"`, never shared across
functions because it was convenient.

**7. Plan, read the plan, then apply by hand.** CI cannot apply. Read the whole
plan, not the summary line: `1 to add, 0 to change, 0 to destroy` and
`1 to add, 0 to change, **3 to destroy**` both start with the same three words.

**8. Record it.** A new system decision is a `D-nn` row in
[`docs/decisions.md`](../../../docs/decisions.md) with the reason. A new
construction decision extends the right ADR. Never only in the `.tf` file —
someone reading the resource in six weeks needs to know what was rejected, not
just what was chosen.

**9. Prove it does what you think.** An SQS consumer must be idempotent and must
return `batchItemFailures`, with `(event_id, handler)` as the key — never
`event_id` alone, because three consumers see the same event (rule 9). A
DynamoDB table used for WebSocket connections must survive a stale entry, because
a client that vanished never told anyone. Neither of those is visible in a plan.

## Verifying a change

The only answer that counts is `terraform plan`. A refactor that claims to change
nothing must print:

```
No changes. Your infrastructure matches the configuration.
```

When a resource moves address — a rename, or wrapping it in `for_each` — use
`terraform state mv` rather than letting it be destroyed and recreated:

```bash
terraform -chdir=terraform/live/dev state mv 'module.identity' 'module.service["identity"]'
```

Skipping that has already produced a `ConflictException` mid-apply, because
Terraform tried to create the new address before destroying the old one.

## Things that have actually broken

| Symptom | Cause |
|---|---|
| `NoSuchBucket` on the state bucket | bootstrap never applied. It is a two-step apply — see `terraform/bootstrap/README.md` |
| `Module not installed` | a new `module` block needs `terraform init` again |
| `ConflictException: Route with key … already exists` | a resource changed address; `state mv` first |
| A resource created in the wrong account | `AWS_PROFILE` unset, so the default credentials were used. The documented profile is `workflow-agent-810` |
