# Lambda warmer (D-185)

**What:** an EventBridge rule per function invokes its `live` alias every 5 minutes with `{"warmup":true}`, so one instance stays warm and the first request of a demo does not pay a cold start. Off by default, a temporary tool for demo days (`terraform/live/dev/warmer.tf`).

**Targets (3):** `chat-dev` (HTTP, 512 MB), `identity-dev` (HTTP, 128 MB), `ott-chat-ws-dev` (WebSocket, 512 MB). Not the SQS consumers, outbox relays or `realtime` (no interactive entrypoint).

**How the ping is handled:** `platform/src/warmup.ts` `withWarmup()` wraps the handler in each `lambda.ts`. The event must be an object whose only key is `warmup: true` (an API Gateway event has `requestContext` and more, so it never matches). Module-level init has already run by then (that is what warms). The reply `{warmedUp:true}` is returned before the handler, database, SSM or network, and nothing is logged. Proof: `platform/tests/warmup.test.ts`.

## Three pitfalls

1. **Alias, not `$LATEST`.** Real traffic runs on the `live` alias. A warm `$LATEST` is another environment nobody calls.
2. **Never touch the database.** A Neon connection every few minutes keeps compute awake 24/7 (D-145). The warm-up path must stay before any I/O.
3. **Keeps ONE instance warm.** Concurrent requests beyond it still cold-start.

## Cost (worst case, 5 min, 3 functions, a ping taking a full second)

| Item | Amount | Free tier / price |
| --- | --- | --- |
| Invocations | 288/day/function = 864/day = 25 920/month | 1 000 000 requests/month free |
| Compute chat-http (0.5 GB) | 4 320 GB-s | 400 000 GB-s/month free (all functions) |
| Compute chat-ws (0.5 GB) | 4 320 GB-s | |
| Compute identity (0.125 GB) | 1 080 GB-s | |
| **Compute total** | **9 720 GB-s (2.4% of free)** | real pings take a few ms, so about 1% of this |
| EventBridge scheduled rules | 3 rules | free |
| CloudWatch Logs ingest | START/END/REPORT only, about 0.3 KB x 25 920 = about 8 MB/month; the warm-up writes no line | 5 GB/month free ingest |

Inside the free tier on every line: about $0. Even past the free tier it would be cents (Lambda arm64 $0.0000133334/GB-s, $0.20 per million requests). Backstop: the $5 monthly budget alarm `ott-monthly-cost-dev` (`budget.tf`). A rate under 5 minutes is refused by a variable validation.

## Commands (in `terraform/live/dev`)

- **ON**, only AFTER the three functions are redeployed with the warm-up code (`make deploy-service`, deploying skill): `terraform apply -var warmer_enabled=true`
- **OFF:** `terraform apply` (default false) or `terraform apply -var warmer_enabled=false`. It destroys exactly the 9 warmer resources.

Before the code is deployed a ping would run the old handler on a non-API-GW event (an error, and a database touch). Deploy first.

## Verify after enabling

```
FN=chat-dev   # also identity-dev, ott-chat-ws-dev (use `terraform output` or the console for the exact name)
for M in Invocations Errors; do aws cloudwatch get-metric-statistics --region ap-southeast-1 \
  --namespace AWS/Lambda --metric-name $M --dimensions Name=FunctionName,Value=$FN Name=Resource,Value=$FN:live \
  --start-time $(date -u -v-1H +%FT%TZ) --end-time $(date -u +%FT%TZ) --period 300 --statistics Sum; done
aws events list-rules --name-prefix $FN --region ap-southeast-1   # rate(5 minutes), ENABLED
```

Expect Invocations about 1 per 5 min (plus real traffic) and Errors 0. No database was touched: the code path is unreachable from a warm-up (the unit test is the proof). Next morning, check Neon console compute hours did not climb overnight (an idle project should show about 0).
