# Baseline record (vision step F5)

Taken **2026-11-19**, about 23:30 +07 (16:29 UTC), against `ott-*-dev` in `ap-southeast-1`.
Repository at `53ffc78` (main, PR #251); the deployed code is whatever CI and the by-hand
deploys last put on each `live` alias that day. Numbers cover the 7 days up to the
measurement. The log groups are small, so the whole record cost well under one cent:
about 14 MB of Lambda logs scanned for the function table, 2.6 MB of API access log for the
routes, about 12 MB for the two minify comparisons.

This is the yardstick later stages compare with. It is also the place to say plainly what
is **not** measured (end of file).

## Lambda, last 7 days (CloudWatch Logs Insights over `REPORT` lines)

`init` = `@initDuration`, only present on a cold start. All times in ms. "max used" is the
`@maxMemoryUsed` peak in MB against the configured size in the second column.

| function | MB | invocations | cold starts | cold % | init p50 | init p95 | init max | duration p50 | duration p95 | billed avg | max used |
|---|---|---|---|---|---|---|---|---|---|---|---|
| ott-chat-dev | 512 | 8650 | 354 | 4.1% | 736 | 939 | 996 | 29 | 517 | 151 | 150 |
| ott-chat-ws-dev | 512 | 2239 | 226 | 10.1% | 478 | 531 | 1011 | 53 | 1675 | 312 | 121 |
| ott-identity-dev | 128 | 2631 | 174 | 6.6% | 504 | 544 | 590 | 56 | 1034 | 204 | 114 |
| ott-analytics-dev | 128 | 603 | 144 | 23.9% | 284 | 307 | 315 | 298 | 2233 | 693 | 100 |
| ott-ai-dev | 256 | 331 | 64 | 19.3% | 522 | 580 | 596 | 252 | 4914 | 1125 | 140 |
| ott-events-dev-chat | 512 | 905 | 78 | 8.6% | 388 | 499 | 533 | 2 | 269 | 87 | 118 |
| ott-events-dev-realtime | 512 | 899 | 92 | 10.2% | 425 | 460 | 503 | 128 | 1741 | 312 | 115 |
| ott-events-dev-notification | 128 | 910 | 78 | 8.6% | 304 | 402 | 423 | 23 | 473 | 112 | 102 |
| ott-events-dev-moderation | 128 | 904 | 75 | 8.3% | 188 | 206 | 215 | 15 | 510 | 92 | 89 |
| ott-events-dev-media | 128 | 707 | 58 | 8.2% | 429 | 483 | 527 | 2 | 199 | 67 | 109 |
| ott-events-dev-analytics | 128 | 902 | 84 | 9.3% | 306 | 408 | 477 | 61 | 965 | 211 | 107 |
| ott-events-dev-identity | 128 | 708 | 55 | 7.8% | 193 | 216 | 219 | 2 | 159 | 44 | 79 |
| ott-chat-outbox-dev | 256 | 7395 | 118 | 1.6% | 344 | 378 | 391 | 22 | 69 | 44 | 101 |
| ott-identity-outbox-dev | 256 | 10080 | 97 | 1.0% | 301 | 377 | 397 | 24 | 112 | 41 | 108 |
| ott-keepalive-dev | 128 | 7 | 7 | 100% | 413 | 424 | 424 | 1316 | 1434 | 1739 | 103 |
| ott-backup-dev | 1024 | 2 | 2 | 100% | 416 | 572 | 572 | 2262 | 10046 | 6648 | 128 |
| ott-dr-restore-dev | 1024 | 1 | 1 | 100% | 404 | 404 | 404 | 49043 | 49043 | 49447 | 132 |

Reading it:

- Cold start is **190 to 740 ms** everywhere, 5 to 10 % of invocations on the consumers and
  the WebSocket, 4 % on chat HTTP. `ott-chat-dev` is the worst at p50 736 ms (cause not
  investigated; it is also the largest bundle after `ai`).
- Memory is the same story on every function: peak 80 to 150 MB. The 512 MB functions
  (chat, realtime) use under a third of what they are given; whether the extra memory buys
  CPU time is a separate experiment, not decided here.
- `ott-ai-dev` (p95 4.9 s) and `ott-analytics-dev` (p95 2.2 s) are slow in the handler, not
  at init; `ott-chat-ws-dev` p95 1.7 s is handler time too.
- keepalive, backup and dr-restore run a handful of times a week; their rows are one to
  seven samples and say little.

## API latency, HTTP API access log `ott-chat-dev`

`/aws/vendedlogs/apigw/ott-chat-dev` carries `routeKey`, `status` and `responseLatency`
(API Gateway's own measure, ms, includes Lambda init when it happens). **It only exists
since 2026-11-19 ~11:47 UTC** (the log group was created that day), so these are about 5
hours of traffic, not 7 days, and that traffic includes smoke runs. The route table below is
the 2 997 requests present at 16:30 UTC; the status table was run half an hour later and holds
6 721 (the stack was being smoke-tested and load-probed by other work in between, so treat
both as "a busy afternoon", not a quiet baseline).

| route | n | p50 | p95 | max |
|---|---|---|---|---|
| ANY /api/v1/conversations/{proxy+} | 845 | 30 | 175 | 1542 |
| ANY /api/v1/conversations | 445 | 25 | 177 | 2725 |
| ANY /api/v1/friend-requests | 410 | 74 | 469 | 1951 |
| ANY /api/v1/presence/{proxy+} | 309 | 55 | 274 | 1221 |
| POST /api/v1/conversations/{id}/messages | 245 | 113 | 298 | 1634 |
| ANY /api/v1/analytics/{proxy+} | 134 | 350 | 1606 | 1945 |
| ANY /api/v1/sync | 96 | 26 | 319 | 1447 |
| ANY /api/v1/contacts | 87 | 67 | 1020 | 1880 |
| POST /api/v1/conversations | 78 | 26 | 41 | 183 |
| ANY /api/v1/me | 75 | 107 | 1569 | 1872 |
| ANY /api/v1/ai/{proxy+} | 61 | 408 | 8449 | 13948 |
| ANY /api/v1/users | 35 | 67 | 139 | 143 |
| ANY /api/v1/people/{proxy+} | 35 | 78 | 1865 | 2201 |

(15 more routes under 30 requests each were left out.)

By status: 200 x 2826 (p50 39 ms, p95 884, p99 1722); 201 x 1113 (p50 67, p95 139);
204 x 271; **403 x 2170** (p50 27; cause not investigated);
**429 x 261** (p50 1 ms: API Gateway throttling, answered without reaching Lambda);
401 x 57; **503 x 14** (p50 13.3 s, p95 16.2 s); 400 x 2; 404 x 1.
API 5xx rate is therefore 14 / 6 721 = 0.2 %. (The 503s are the slow ones; the `/ai` routes
are the only ones with 13 s responses in the route table, so they are the likely source, but the
status table does not carry the route; not verified.)

## Minify experiment (tried, measured, **reverted**)

`esbuild --minify --legal-comments=none` on every Lambda bundle (no `--keep-names`: the only
`error.name` checks are on AWS SDK errors, which are external and not minified, and on
runtime errors `AbortError`/`TimeoutError`; no class of ours is identified by name; no
source map: nothing parses stack traces and no alarm reads them). `scripts/guard-files.sh`
still passed on every zip.

### Size (esbuild output, same sources)

| function | index.mjs before | after | zip before | after |
|---|---|---|---|---|
| ott-ai-dev | 1639 KB | 720 KB (-56%) | 253 KB | 166 KB (-34%) |
| ott-analytics-dev | 648 KB | 291 KB (-55%) | 124 KB | 84 KB (-32%) |
| ott-events-dev-analytics | 444 KB | 200 KB (-55%) | 85 KB | 55 KB (-35%) |
| ott-chat-dev | 866 KB | 391 KB (-55%) | 174 KB | 110 KB (-37%) |
| ott-chat-outbox-dev | 258 KB | 107 KB (-59%) | 54 KB | 33 KB (-39%) |
| ott-events-dev-chat | 510 KB | 225 KB (-56%) | 102 KB | 61 KB (-40%) |
| ott-chat-ws-dev | 674 KB | 299 KB (-56%) | 133 KB | 86 KB (-35%) |
| ott-identity-dev | 716 KB | 328 KB (-54%) | 139 KB | 94 KB (-33%) |
| ott-identity-outbox-dev | 258 KB | 107 KB (-59%) | 54 KB | 33 KB (-39%) |
| ott-events-dev-identity | 391 KB | 174 KB (-56%) | 77 KB | 50 KB (-36%) |
| ott-events-dev-media | 128 KB | 63 KB (-51%) | 23 KB | 16 KB (-29%) |
| ott-events-dev-moderation | 293 KB | 124 KB (-58%) | 59 KB | 37 KB (-37%) |
| ott-events-dev-notification | 434 KB | 192 KB (-56%) | 83 KB | 54 KB (-36%) |
| ott-events-dev-realtime | 422 KB | 187 KB (-56%) | 81 KB | 52 KB (-36%) |
| ott-keepalive-dev | 73 KB | 38 KB (-47%) | 19 KB | 15 KB (-22%) |
| ott-backup-dev | 82 KB | 44 KB (-47%) | 22 KB | 17 KB (-23%) |
| ott-dr-restore-dev | 85 KB | 46 KB (-46%) | 23 KB | 18 KB (-22%) |
| total | 7920 KB | 3536 KB (-55%) | 1508 KB | 983 KB (-35%) |

### Cold start (`initDuration`), same day, old versus minified version

Both builds were deployed to dev one function at a time (`make deploy-service`, smoke
and a 1-minute alarm watch each; nothing broke, no rollback needed by the bundle). Then
each version was invoked directly by qualifier (`function:version`) in bursts of 8 to 24
concurrent calls, so both ran cold under the same conditions in the same hour. Payloads were
inert (`{"Records":[]}` for consumers, an unknown route for HTTP, `{}` for the outbox relays).
`n` is the number of cold starts sampled; ms.

| function | old p50 (n) | minified p50 (n) | old avg | minified avg |
|---|---|---|---|---|
| events-media | 439 (15) | 427 (6) | 410 | 412 |
| events-moderation | 148 (3) | 152 (8) | 161 | 166 |
| events-notification | 374 (8) | 365 (7) | 346 | 347 |
| events-identity | 159 (7) | 153 (8) | 177 | 169 |
| events-realtime | 440 (8) | 339 (7) | 434 | 362 |
| events-analytics | 384 (8) | 370 (8) | 354 | 347 |
| events-chat | 458 (8) | 436 (7) | 454 | 431 |
| chat-outbox | 279 (8) | 353 (8) | 298 | 338 |
| identity-outbox | 285 (8) | 281 (5) | 313 | 306 |
| ai | 557 (8) | 537 (8) | 533 | 530 |
| analytics (http) | 239 (19) | 287 (7) | 251 | 274 |
| identity (http) | 638 (11) | 698 (1) | 596 | 698 |
| chat (http) | no cold sample | 869 (1) | | |

**Result: no consistent gain.** Medians move between -101 and +74 ms, averages between -72
and +40 ms, in both directions, which is the spread of the measurement itself (the same
version differs by 50 to 100 ms between bursts). Only `events-realtime` improved clearly, and
`chat-outbox` and `analytics` got worse. Initialisation time here is not parse time: it is
module load plus the SDK import plus connecting and reading configuration, and the extra
CPU Lambda grants during init hides a 400 KB parse. Per the brief ("if minify does not lower
initDuration, revert it"), the `--minify` change was **not merged**, and dev was
redeployed from unminified code. The smaller bundles are real (-55 % raw, -35 % zip) but buy
only upload time and a few MB of ephemeral storage. If bundle size ever matters, the
change is two flags on the esbuild lines in `scripts/bundle-service.sh`, `deploy-keepalive.sh`,
`deploy-backup.sh` and `deploy-restore.sh`; the comparison above is the evidence to start from.

## Not measured

- **Delivery latency p50/p95** (send to a socket receiving it, the main F5 figure): needs the
  F4 load test or an instrumented client; nothing in the logs records both ends.
- **Cost per month**: needs Cost Explorer or the invoice; not read here.
- **Lambda error rate**: the `Errors` metric was not pulled; only the API 5xx rate above.
- **`ott-chat-ws-dev` cold start before/after** and a controlled **chat HTTP** cold start:
  a WebSocket function cannot be invoked with an inert payload, and warm environments from
  live traffic left no cold sample for chat HTTP v81.
- **API latency over 7 days**: the access log only exists for the last ~5 hours.
- **`smoke-statistics` could not run**: the smoke account `an@example.com` is not an admin
  on dev, so every analytics read answers 403 `not an admin` (also before this change). The
  two analytics functions were deployed with `--no-smoke`, covered by the alarm watch only.
  Fix: set `SMOKE_EMAIL` / `SMOKE_PASSWORD` to an admin of the dev stack.
- **Integration tests** (`pnpm test:integration`) had 47 failures of 506 on this machine, all
  `relation "identity.account_roles" does not exist` in the local database (its migrations
  are behind main); unrelated to bundling, not investigated further. `pnpm test:unit`:
  387 files, 3 775 tests, all pass.
