#!/usr/bin/env bash
# Measures, on the **deployed** stack, how long a block takes to reach chat:
#
#   block   - seconds from `PUT /blocks/:id` until chat refuses the blocked
#             person's send (403 `detail.reason: BLOCKED`)
#   unblock - seconds from `DELETE /blocks/:id` until chat stops saying BLOCKED
#             (it says NOT_FRIENDS instead: a block ends the friendship and an
#             unblock does not bring it back, D-120)
#
#   AWS_PROFILE=... ./scripts/measure-block-latency.sh [rounds]     # default 3
#
# Why it exists: identity writes the block and an outbox row; the relay
# publishes it; SNS, SQS and chat's consumer update chat's copy of blocks, and
# chat reads only that copy (D-129). Until the copy changes, the blocked person
# can still write. D-165 made identity wake its relay after a write; this is the
# number that proves it (docs/ops/realtime-latency.md).
#
# Two throw-away dev users, never the an/binh pair that smoke-realtime.sh
# needs: blocking ends a friendship and unblocking does not restore it, so the
# script re-makes the friendship itself at the start of every round. Override
# with BLOCKER_EMAIL / BLOCKED_EMAIL (+ _PASSWORD). It leaves a few probe
# messages in their direct conversation (every send that succeeds while the
# block has not yet landed), and ends unblocked and not friends.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

[ -f .env ] || { echo ".env not found — see docs/ops/aws-account.md" >&2; exit 1; }
# shellcheck disable=SC1091
set -a; . ./.env; set +a

: "${AWS_PROFILE:?set AWS_PROFILE — see docs/ops/aws-account.md}"
export AWS_REGION="${AWS_REGION:-ap-southeast-1}"

ROUNDS="${1:-3}"
export BLOCKER_EMAIL="${BLOCKER_EMAIL:-chi@example.com}"
export BLOCKER_PASSWORD="${BLOCKER_PASSWORD:-correct-horse-8}"
export BLOCKED_EMAIL="${BLOCKED_EMAIL:-smoke@ott.local}"
export BLOCKED_PASSWORD="${BLOCKED_PASSWORD:-smoke-test-only-8}"
export ROUNDS

BASE="https://$(terraform -chdir=terraform/live/dev output -raw cloudfront_domain_name)/api/v1"
export BASE
echo "http: $BASE   rounds: $ROUNDS   blocker: $BLOCKER_EMAIL   blocked: $BLOCKED_EMAIL"

node --input-type=module -e '
const env = process.env;
const BASE = env.BASE;
const ROUNDS = Number(env.ROUNDS);
const POLL_MS = 250;
const GIVE_UP_MS = 150_000;
// A pause between the setup and the action under test, as a person has: the
// latency is of the action, not of the call made a moment earlier.
const SETTLE_MS = Number(env.SETTLE_MS ?? 3000);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const signin = async (email, password) => {
  const r = await fetch(`${env.DEV_SUPABASE_URL}/auth/v1/token?grant_type=password`, {
    method: "POST",
    headers: { apikey: env.DEV_SUPABASE_ANON_KEY, "Content-Type": "application/json" },
    body: JSON.stringify({ email, password }),
  });
  const token = (await r.json()).access_token;
  if (!token) throw new Error(`could not sign in ${email} — has the dev database been seeded?`);
  return token;
};

const call = async (token, method, path, body) => {
  const r = await fetch(`${BASE}${path}`, {
    method,
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await r.text();
  let json;
  try { json = text ? JSON.parse(text) : undefined; } catch { json = undefined; }
  return { status: r.status, json };
};

const reasonOf = (r) => r.json?.error?.detail?.reason ?? r.json?.error?.code ?? `HTTP ${r.status}`;
const expectOk = (r, what) => {
  if (r.status >= 300) throw new Error(`${what} answered ${r.status}: ${JSON.stringify(r.json)}`);
  return r;
};

const blockerToken = await signin(env.BLOCKER_EMAIL, env.BLOCKER_PASSWORD);
const blockedToken = await signin(env.BLOCKED_EMAIL, env.BLOCKED_PASSWORD);
const blockerId = expectOk(await call(blockerToken, "GET", "/me"), "GET /me (blocker)").json.id;
const blockedId = expectOk(await call(blockedToken, "GET", "/me"), "GET /me (blocked)").json.id;

const send = (conversationId) =>
  call(blockedToken, "POST", `/conversations/${conversationId}/messages`, {
    body: `latency probe ${new Date().toISOString()}`,
    kind: "text",
    clientMsgId: crypto.randomUUID(),
  });

// Poll until `done(answer)`; returns ms since `t0`, or throws after GIVE_UP_MS.
const until = async (t0, what, attempt, done) => {
  for (;;) {
    const answer = await attempt();
    if (done(answer)) return { ms: Date.now() - t0, answer };
    if (Date.now() - t0 > GIVE_UP_MS) throw new Error(`${what}: still "${reasonOf(answer)}" after ${GIVE_UP_MS / 1000}s`);
    await sleep(POLL_MS);
  }
};

// Start every round from: not blocked, friends, a conversation, sends succeed.
const prepare = async () => {
  await call(blockerToken, "DELETE", `/blocks/${blockedId}`);
  await call(blockerToken, "DELETE", `/friends/${blockedId}`);
  const request = expectOk(
    await call(blockedToken, "POST", "/friend-requests", { userId: blockerId }),
    "POST /friend-requests",
  ).json;
  expectOk(await call(blockerToken, "POST", `/friend-requests/${request.id}/accept`), "accept");
  const t0 = Date.now();
  const opened = await until(t0, "open conversation", () =>
    call(blockedToken, "POST", "/conversations", { kind: "direct", userId: blockerId }),
    (r) => r.status < 300);
  const conversationId = opened.answer.json.id;
  await until(Date.now(), "first send", () => send(conversationId), (r) => r.status < 300);
  return { conversationId, friendshipMs: opened.ms };
};

const median = (xs) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)];
const blockMs = [];
const unblockMs = [];
const friendMs = [];
for (let i = 1; i <= ROUNDS; i++) {
  const { conversationId, friendshipMs } = await prepare();
  friendMs.push(friendshipMs);

  await sleep(SETTLE_MS);
  const t0 = Date.now();
  expectOk(await call(blockerToken, "PUT", `/blocks/${blockedId}`), "PUT /blocks");
  const blocked = await until(t0, "block", () => send(conversationId), (r) => r.status === 403 && reasonOf(r) === "BLOCKED");
  blockMs.push(blocked.ms);

  await sleep(SETTLE_MS);
  const u0 = Date.now();
  expectOk(await call(blockerToken, "DELETE", `/blocks/${blockedId}`), "DELETE /blocks");
  const lifted = await until(u0, "unblock", () => send(conversationId), (r) => reasonOf(r) !== "BLOCKED");
  unblockMs.push(lifted.ms);

  console.log(
    `round ${i} (block at ${new Date(t0).toISOString()}, unblock at ${new Date(u0).toISOString()}): friendship-to-open ${(friendshipMs / 1000).toFixed(1)}s | block-to-refused ${(blocked.ms / 1000).toFixed(1)}s | unblock-to-lifted ${(lifted.ms / 1000).toFixed(1)}s (then ${reasonOf(lifted.answer)})`,
  );
}

const line = (name, xs) =>
  console.log(`${name.padEnd(18)} median ${(median(xs) / 1000).toFixed(1)}s  max ${(Math.max(...xs) / 1000).toFixed(1)}s  min ${(Math.min(...xs) / 1000).toFixed(1)}s  (n=${xs.length})`);
console.log("");
line("block-to-refused", blockMs);
line("unblock-to-lifted", unblockMs);
line("friendship-to-open", friendMs);
'
