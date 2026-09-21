# AWS — what is actually there

Inventoried live on **21 Sep 2026** with the `workflow-agent-810` profile. Account
inventories go stale; re-run the commands at the bottom rather than trusting this
page a month from now.

> ## ott-chat uses this account — 810412312423
>
> Two things follow, and nothing else here needs attention.
>
> **1. Prefix everything `ott-`.** Other projects already live here, so unprefixed names
> collide. Terraform gets its own state bucket, `ott-tfstate-810412312423`.
>
> **2. The account is past its 12-month free tier.** Free in perpetuity: Lambda (1M requests),
> CloudFront (1 TB), SNS, SQS, DynamoDB (25 GB). Not free: **S3** (5 GB) and **API Gateway**
> (1M requests) were 12-month allowances. At this scale that is roughly **$0.10–1.00/month**
> rather than exactly $0 — see [`../architecture.md`](../architecture.md) §4.
>
> The inventory below is kept for reference — mainly so resource names are not reused.

---

## Profiles on this machine

| Profile | Account | Identity | Region | State |
|---|---|---|---|---|
| `workflow-agent-810` | **810412312423** | IAM user `hoangphu7122002ai` | `ap-southeast-1` | works |
| `cafef` | 810412312423 | IAM user `cafef-crawler` | `ap-southeast-1` | works |
| `bachestrator-prod` | 257254022906 | SSO | `us-east-1` | **SSO session expired** |
| `landingly-dev-power-user-150292692670` | 150292692670 | SSO | `us-east-1` | not checked |

- Refresh the expired one with `aws sso login --profile bachestrator-prod`.

## Your permissions in 810412312423

- `hoangphu7122002ai` has **no policy attached directly** (only `IAMUserChangePassword`).
- It is a member of group **`admin`**, which carries **`AdministratorAccess`**.
- So: full control of the account, by group membership.

---

## What is already running in 810412312423

**This account is not empty. It hosts a `momos-servant` deployment.**

| Kind | Name |
|---|---|
| ECS cluster | `momos-servant` |
| Lambda | `momos-servant-receiver` (python3.12) |
| IAM roles | `momos-servant-receiver` · `momos-servant-task` · `momos-servant-task-execution` |
| DynamoDB | `momos-servant-dedup` · `workflow-agent-board-tflock` |
| S3 | `momos-servant-tfstate-810412312423` · `cafef-raw-phunguyen` |
| ECR | `momos-servant` |
| IAM users | `hoangphu7122002ai` · `cafef-crawler` · `momos-servant-ci` · `ltb1002.edmail@gmail.com` |

### Secrets in SSM

```
/momos-servant/claude-oauth-token
/momos-servant/investigate/anthropic-api-key
/momos-servant/investigate/openai-api-key
/momos-servant/investigate/databricks-host
/momos-servant/investigate/databricks-token
/momos-servant/investigate/databricks-warehouse-id
/momos-servant/investigate/cw-aws-access-key-id
/momos-servant/investigate/cw-aws-secret-access-key
```

- These are **real company credentials**, including long-lived AWS access keys.
- Treat this account as production-adjacent, not as a sandbox.

---

## Two mismatches to know about

1. **Prefix.** `infra/envs/test.tfvars` in the `servant` repo declares
   `name_prefix = "workflow-agent-board"`, but what is deployed uses `momos-servant`.
   - Running `terraform apply -var-file=envs/test.tfvars` here would stand up a
     **second, parallel** stack. It would not overwrite `momos-servant` — it would sit
     beside it and cost money.
2. **Leftover state lock.** `workflow-agent-board-tflock` is a remnant of an earlier
   deployment under the old prefix.

---

## The permission boundary that already exists — do not remove it

`momos-servant-task` is the role an agent's container actually runs under. Its entire
inline policy is:

```
Allow  ssm:GetParameter, ssm:GetParameters, ssm:GetParametersByPath
   on  arn:aws:ssm:ap-southeast-1:810412312423:parameter/momos-servant/*
```

- That is **narrow and correct**. Whoever wrote it did the right thing.
- A ticket is untrusted text that reaches the agent directly. If a Task ran under
  `AdministratorAccess`, a bad or injected ticket could reach every resource in the
  account — including the credentials listed above.

**Recommended split**

| What | Runs as | Why |
|---|---|---|
| `terraform apply` | your admin identity, by hand | rare, and someone is watching |
| a Task, every day | a narrow role like `momos-servant-task` | frequent, unattended, fed untrusted input |

- For personal experiments, use a **different account** — `150292692670`, or a fresh
  one. Do not put a sandbox in an account that holds company credentials.

---

## Commands used to produce this page

```bash
aws configure list-profiles
export AWS_PROFILE=workflow-agent-810

aws sts get-caller-identity
aws iam list-groups-for-user --user-name hoangphu7122002ai
aws iam list-attached-group-policies --group-name admin

aws ecs list-clusters
aws lambda list-functions --query 'Functions[].[FunctionName,Runtime]'
aws ssm describe-parameters --query 'Parameters[].Name'
aws dynamodb list-tables
aws s3api list-buckets --query 'Buckets[].Name'
aws ecr describe-repositories --query 'repositories[].repositoryName'
aws iam get-role-policy --role-name momos-servant-task --policy-name momos-servant-task
```
