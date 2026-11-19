# Realtime latency: what was measured, and how to measure it again

2026-11-19 · [D-165](../decisions.md) · dev stack, `ap-southeast-1`, through CloudFront.

Two numbers matter to a person: how long until a message appears on the other side
(`scripts/smoke-realtime.sh`), and how long until a block or an unblock is honoured
(`scripts/measure-block-latency.sh`). They are different paths, so they have different latencies.

```
message  : POST /messages -> chat (commit, outbox) -> SNS -> SQS -> realtime consumer -> PostToConnection -> socket
block    : PUT /blocks -> identity (commit + outbox row by trigger) -> relay -> SNS -> SQS -> chat consumer -> chat's copy of blocks
```

## How to measure

```bash
export AWS_PROFILE=workflow-agent-810 AWS_REGION=ap-southeast-1      # and a .env, docs/ops/aws-account.md

# message delivery: send-to-frame, one run per call (prints "frame arrived N ms after the send")
for i in $(seq 10); do ./scripts/smoke-realtime.sh | grep -E 'POST /messages|frame arrived'; sleep 3; done

# block / unblock: seconds until chat refuses (BLOCKED) / stops refusing the blocked person
./scripts/measure-block-latency.sh 8          # rounds; SETTLE_MS=3000 pauses between setup and action
```

`measure-block-latency.sh` uses `chi@example.com` (blocker) and `smoke@ott.local` (blocked), never the
`an`/`binh` pair `smoke-realtime.sh` needs: a block ends the friendship and an unblock does not restore
it (D-120), so the script re-makes the friendship itself each round and ends unblocked and not friends.
It leaves a few `latency probe` messages in their direct conversation (every send that succeeds before
the block lands). "unblock" ends when chat answers `NOT_FRIENDS` instead of `BLOCKED`.

## Before (identity relay on `rate(1 minute)` only)

Message delivery, `smoke-realtime.sh` x10 (ms from the send to the frame on the other socket):

| runs | min | median | mean | max |
|---|---|---|---|---|
| 10 | 318 | 626 | 720 | 1710 |

(318 319 386 470 608 645 693 880 1173 1710; `POST /messages` itself 234 to 1090 ms, median 416.)
The slow tail is a cold Lambda or Neon wake, not the fan-out chain.

Block and unblock, `measure-block-latency.sh` x4:

| step | median | min | max |
|---|---|---|---|
| block to refused | 59.4 s | 57.8 s | 59.6 s |
| unblock to lifted | 60.0 s | 59.6 s | 60.1 s |
| friendship to chat opening a conversation | 59.0 s | 28.8 s | 59.8 s |

That is the whole schedule period, not a lag on top of it: the measuring script acts right after the
previous step, which lands just after the relay ran. A person gets 0 to 60 s plus the few
seconds after the relay (the QA report said about 1.5 minutes; cold functions add to the tail).

## After (D-165: identity wakes its own relay after a write)

`measure-block-latency.sh` x8, warm functions:

| step | median | min | max |
|---|---|---|---|
| block to refused | 0.4 s | 0.4 s | 1.3 s |
| unblock to lifted | 0.5 s | 0.4 s | 0.8 s |
| friendship to chat opening a conversation | 0.2 s | 0.1 s | 0.6 s |

Message delivery is not touched by D-165 (a `smoke-realtime.sh` run during the chat deploy gave 1412 ms,
a cold function). The call route cache fell from 60 s to 10 s; see `docs/ops/calls.md`.

### The first version was wrong, and the numbers showed it

The first version copied chat's adapter, which skips a wake within 1 s of the previous one and schedules
a trailing invoke with `setTimeout`. Measured with it: block to refused median 56 s (4 of 6 rounds
waited for the schedule), friendship 53 s. CloudWatch said why: the relay started ~70 ms after the
HTTP handler did. A timer does not survive Lambda freezing the container; it fired when the next request
thawed the container, before that request had written, and that request's own wake was then skipped as
"too soon". identity's adapter has no debounce now. chat's adapter still has it (its wakes are rarer);
the same flaw applies there, and nothing has been measured against it.

## What is not measured

- A cold identity function or a cold relay adds a second or two to the first block after a quiet period.
- The 60 s `rate(1 minute)` schedule is still the safety net: a lost wake costs up to a minute, never the event.
- Message delivery at 0.3 to 1.7 s is the SNS and SQS chain plus cold starts. Sending the frame from the
  commit path (a plan item that was held back) would be the next step if that matters; it is not needed
  for blocks.
