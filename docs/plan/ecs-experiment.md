# ECS Fargate experiment (Stage 6, dev only)

**Status:** in progress · **Date:** 2026-11-19 · **Decision:** D-163 · **Design:** [`architecture-vision.md`](./architecture-vision.md) §10

Question: does running the HTTP services on Fargate in a public-subnet VPC beat Lambda on
latency, at a cost that is still about $0 when nothing runs?

Answer shape: the service is built and **switched off** (`desired_count = 0`, every route on
Lambda). It is turned on only to measure.

## What is built, and what it costs idle

| Resource | Idle price | Notes |
|---|---|---|
| VPC, 2 public subnets, route table, internet gateway | $0 | no NAT Gateway, no ALB, no interface endpoints (rule 1, D-163) |
| Security groups (task, VPC Link) | $0 | task: inbound 8080 from the VPC Link group only |
| Gateway endpoints S3, DynamoDB | $0 | the only endpoint kind rule 1 allows |
| ECS cluster, task definition, service (desired 0), `FARGATE_SPOT` capacity provider | $0 | Container Insights off |
| ECR repository, keep 10 images | about $0.10/GB-month | about 100 MB an image, so under $0.10; the first 500 MB are free for 12 months on a new account |
| CloudWatch log group, 7 days | $0 | billed on ingestion, so only while a task logs |
| Cloud Map private DNS namespace + SRV service | **$0.50/month** | a Route 53 private hosted zone; the only recurring cost. Under the $1 limit, kept |
| API Gateway VPC Link (v2) + integration | $0 | no hourly charge for HTTP API VPC links |
| IAM roles, SSM references | $0 | secrets are read from existing SSM parameters |
| **Public IPv4 of the task** | **$0 idle** | $0.005/h **only while a task runs** |

Idle total: **about $0.50/month**.

## Running price (ap-southeast-1, verified 2026-11-19 against the AWS Price List API)

| Item | Price |
|---|---|
| Fargate ARM vCPU | $0.04045 per vCPU-hour |
| Fargate ARM memory | $0.00442 per GB-hour |
| Ephemeral storage (20 GB included) | $0.000133 per GB-hour beyond 20 GB |
| Public IPv4, in use | $0.005 per hour |
| Fargate Spot | up to 70 % below on-demand (a market rate, not in the Price List API) |

One task, 0.25 vCPU / 0.5 GB:

| | per hour | per month if left on (730 h) |
|---|---|---|
| Fargate on demand | $0.0123 | $9.0 |
| Fargate Spot (at the 70 % ceiling) | about $0.0037 | about $2.7 |
| Public IPv4 | $0.0050 | $3.65 |
| **Total, Spot** | **about $0.0087** | **about $6.3** |
| **Total, on demand** | **$0.0173** | **$12.6** |

The experiment runs for minutes, so it costs fractions of a cent. Leaving it on costs about
$6-13/month more than switched off, and that is the number to weigh against Lambda's cold start.

## How to turn it on and off

See the "Operating" section at the bottom, filled in when the experiment is built.

## Measurements

Filled in after the run.
