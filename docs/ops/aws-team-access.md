# AWS access for the team

Three accounts, two roles, one shared AWS account. This page is what a new
teammate reads once and then keeps as a reference.

Everything is in **`ap-southeast-1` (Singapore)**. Every resource this project
owns is named `ott-*`; anything not named `ott-*` belongs to another project in
the same account and you cannot touch it (see §4).

---

## 0. Where the app lives

| | URL |
|---|---|
| Web (users) | **https://chat.phufamily.com** |
| Admin (D-125) | **https://admin.chat.phufamily.com** — its own CloudFront; `/admin/` on the web domain is *not* it |

`/ott-chat/dev/public-url` in SSM holds the web address. The `*.cloudfront.net`
names still answer, but give people these.

**Admin demo account:** `admin.demo@phufamily.com`, a row in `identity.admins`
(dev). The password is handed over privately, like the AWS ones below. Being an
admin is that row, nothing else: insert it to grant, set `deleted_at` to revoke;
the `AdminChanged` event carries it to analytics within about a minute.

## 1. Signing in

**https://ott-chat-hcmut.signin.aws.amazon.com/console**

| Username | Role |
|---|---|
| `huy` | SRE |
| `thong` | Developer |
| `cac` | Developer |

Your temporary password arrives privately, not in the group chat. It **must be
changed on first sign-in** — AWS will prompt you.

### Do these two things immediately

1. **Change the password** to something you have not used elsewhere.
2. **Turn MFA on.** IAM → Security credentials → Assign MFA device. You have
   permission to do this for yourself and nobody else has to approve it. This
   account holds the project's database URL and JWT secret; a password alone is
   not enough to protect them.

### Command line

No access keys have been created for you. Make your own when you need one:

```
IAM → Users → <you> → Security credentials → Create access key
aws configure --profile ott
```

Then `export AWS_PROFILE=ott`. Treat the secret like a password: never in git,
never in a chat message, never in a `.tfvars` file.

---

## 2. What a Developer can do

**Everything on `dev`**, including infrastructure. You write Terraform, so you
run Terraform:

```
cd terraform/live/dev
terraform init
terraform plan          # always read this
terraform apply
```

That creates and destroys Lambda functions, DynamoDB tables, SQS queues, SNS
topics, S3 buckets, API Gateway routes, CloudFront behaviour and the IAM roles
the functions run as. It writes `dev/terraform.tfstate` in the state bucket.

You can also:

| | |
|---|---|
| Ship code | `./scripts/deploy-service.sh <service> dev [entrypoint]` |
| Read logs | CloudWatch Logs, all of them, including live tail |
| Read dev secrets | `/ott-chat/dev/*` in SSM — the database URL, Supabase keys |
| Poke the data | DynamoDB items, S3 objects in the web and media buckets |
| Replay a queue | SQS send/receive/redrive, SNS publish, on `ott-*` |
| Invalidate CloudFront | after a web deploy |

## 3. What only the SRE can do

The split is **environment, not capability**. A developer and the SRE have the
same powers over `dev`. The difference is production:

| | Developer | SRE |
|---|---|---|
| `terraform apply` on `live/dev` | ✅ | ✅ |
| Create IAM roles named `ott-*` | ✅ | ✅ |
| Write `dev/terraform.tfstate` | ✅ | ✅ |
| `/ott-chat/prod/*` secrets | ❌ | ✅ |
| `prod/terraform.tfstate` | ❌ not even readable | ✅ |
| Anything named `ott-*-prod` | ❌ | ✅ |
| Change the state bucket's own policy | ❌ | ✅ |

Production does not exist, and is not planned (D-141): dev is the only
environment.
The fence went up before there was anything behind it, which is the only
sensible order.

---

## 4. What nobody can do, including the SRE

Two sets of things are denied outright. An explicit deny in IAM beats every
allow, so these hold even if someone is later given a broader policy.

### The project's cost rule, enforced for the first time

`AGENTS.md` rule 1 says never create a NAT gateway, ALB, VPC or VPC endpoint.
Until now that was a sentence in a file. It is now a policy:

```
ec2:CreateNatGateway            denied   ← $43/month, the most expensive mistake available
ec2:CreateVpc                   denied
ec2:CreateVpcEndpoint           denied
ec2:AllocateAddress             denied
ec2:RunInstances                denied
elasticloadbalancing:Create*    denied
rds · elasticache · eks · redshift · opensearch   Create*   denied
```

**NFR-16 fixes recurring infrastructure cost at $0.** The whole system runs
under $0.50/month because nothing is provisioned that runs when nobody is using
it. One NAT gateway would multiply the bill by ninety.

If the project genuinely needs one of these later, it is a decision worth
recording — and it gets made by the account owner, deliberately, not by an
autocomplete in a `.tf` file.

### Other projects in this account

This AWS account is shared with unrelated work. Those resources are denied by
name and by id:

```
SSM     /momos-servant/*             ← credentials belonging to another organisation
Lambda  momos-servant-*
ECS     cluster momos-servant   ·  ECR  momos-servant
API GW  3mecx3fuka
Dynamo  momos-servant-dedup  ·  workflow-agent-board-tflock
S3      momos-servant-tfstate-*  ·  cafef-raw-phunguyen
IAM     role/momos-servant*  ·  user/momos-servant-ci  ·  user/cafef-crawler
```

Some of those hold live credentials for systems that have nothing to do with
this course. **If you ever find you can read one, say so immediately** — that is
a misconfiguration, not a discovery.

Billing, account settings and AWS Organizations are also denied to everyone.

---

## 5. If something is denied and you think it should not be

Say so. Do not work around it, and do not ask the account owner to widen a
policy in a hurry — a deny that fires is either correct or a bug in the policy,
and both are worth ten minutes.

Two that are deliberate and will not change:

- **Creating IAM users, or roles not named `ott-*`.** Nobody in either group can
  do this. It is how an account stops being auditable.
- **Reading another project's secrets.** Not negotiable in either direction.

---

## 6. Where to start

| | |
|---|---|
| The rules that bind every change | [`AGENTS.md`](../../AGENTS.md) |
| How to do a thing | `.claude/skills/` — they load themselves |
| Why a decision was made | [`docs/decisions.md`](../decisions.md) — D-01…D-116 |
| What has already gone wrong | [`docs/ops/servant-findings.md`](servant-findings.md) |
| The live system | https://d1b74qyjybwwtc.cloudfront.net |

Read `AGENTS.md` first. It is short, and every rule in it exists because
something went wrong without it.
