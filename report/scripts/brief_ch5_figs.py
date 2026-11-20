"""Condensed report, chapter 5 (Key flows): four sequence diagrams.

Run:   cd report/scripts && CHROME=/usr/bin/google-chrome python3 brief_ch5_figs.py [name ...]
Out:   report/figures/fig-b5-<name>.png  (and figures/svg/fig-b5-<name>.svg)

Reuses the sequence-diagram DSL of ch05_figs.py (same box kinds, arrows and legend). That module writes
fig-ch05-<name>; we render under a temporary name and move the result, so no existing figure is touched.
Facts checked against main on 2026-11-18:
  send      services/chat/internal/application/send-message.ts (takeRate first, D-148), publish-message-sent.ts
            (MessageSent published inline, best-effort; the chat outbox carries ConversationChanged only, D-130/D-145)
  realtime  clients/web/src/modules/chat/services/chatSocket.ts (min(30000, 500*2^n)), hooks/usePresence.ts (60 s),
            hooks/useTyping.ts (3 s), services/realtime/internal/application/announce-read.ts, sync-since.ts
  ai        services/ai/internal/application/execute-text.ts, adapters/outbound/google/executor.ts (12 s, no retry
            after timeout), domain/usage-policy.ts, chat adapters/outbound/ai/ai-http-client.ts (18 s)
  deletion  docs/decisions.md D-147, services/identity/internal/domain/account-deletion.ts,
            services/*/internal/application/handle-account-deleted.ts, terraform/live/dev/account-deletion.tf (not applied)
"""
from __future__ import annotations

import os
import shutil
import subprocess
import sys
import time

import ch05_figs as c5
from ch05_figs import Seq

FIG = c5.FIG


def out(s: Seq, name: str) -> None:
    s.name = f"b5tmp-{name}"
    for attempt in range(5):
        try:
            s.render(False)
            break
        except subprocess.CalledProcessError:
            time.sleep(3)
    tmp = f"fig-ch05-b5tmp-{name}"
    shutil.move(FIG / f"{tmp}.png", FIG / f"fig-b5-{name}.png")
    shutil.move(FIG / "svg" / f"{tmp}.svg", FIG / "svg" / f"fig-b5-{name}.svg")
    try:
        os.remove(FIG / "slides" / f"{tmp}.png")
    except FileNotFoundError:
        pass
    print(f"  -> fig-b5-{name}.png")


def send():
    s = Seq("send", "Send a message",
            "limit first, store once, publish one event, answer; fan-out to the other members happens after the answer",
            "Take-away: the 201 means stored and published, not delivered; a retry can never store a second copy.")
    s.actor("web", "Web clients", "sender, members", "client")
    s.actor("chat", "chat Lambda", "HTTP API", "service")
    s.actor("db", "Neon Postgres", "schema chat", "store")
    s.actor("sns", "SNS topic", "one for all events", "queue")
    s.actor("q", "SQS queues", "one per consumer", "queue")
    s.actor("rt", "realtime Lambda", "SQS consumer", "service")
    s.note("web", "draws the message as 'sending' with a clientMsgId made on the device")
    s.on("chat")
    s.msg("web", "chat", "POST /conversations/:id/messages\n{kind, body, clientMsgId}")
    s.on("db")
    s.msg("chat", "db", "takeRate(chat.send, user): one counter row")
    s.off("db")
    s.fr("alt", "over the limit (D-148)", "web", "db")
    s.msg("chat", "web", "429 RATE_LIMITED + retryAfterSec", "res")
    s.els("within the limit")
    s.note("chat", "membership, block check (direct chat), Tier 1 word list, attachment", num=True)
    s.on("db")
    s.msg("chat", "db", "INSERT chat.messages\nON CONFLICT (conversation_id, client_msg_id)")
    s.msg("db", "chat", "row with seq (a retry gets the first row back)", "res")
    s.off("db")
    s.msg("chat", "sns", "Publish MessageSent\n(inline, awaited, best-effort)")
    s.msg("chat", "web", "201 {message, seq}", "res")
    s.end()
    s.off("chat")
    s.sep("after the answer")
    s.msg("sns", "q", "fan-out, at least once", "async")
    s.on("rt")
    s.msg("q", "rt", "batch of records", "async")
    s.note("rt", "claim (eventId, 'realtime'); look up the members' sockets", num=True)
    s.msg("rt", "web", "MessageFrame to every connected device of every member", "async")
    s.off("rt")
    s.note("q", "the other consumers (notification, analytics, moderation, ...) work in parallel;\nthree failed receives move a record to its DLQ", num=True)
    out(s, "send")


def realtime():
    s = Seq("realtime", "Real-time delivery and catch-up",
            "the socket pushes what it can; after a gap the client pulls everything above its cursor",
            "Take-away: a dead socket loses a push, never a message, because the cursor sync refetches the gap.")
    s.actor("web", "Recipient client", "chatSocket, useSync", "client")
    s.actor("ws", "chat-ws Lambda", "API GW WebSocket", "service")
    s.actor("ddb", "DynamoDB", "connections, TTL", "store")
    s.actor("rt", "realtime Lambda", "SQS consumer", "service")
    s.actor("chat", "chat Lambda", "GET /sync", "service")
    s.actor("db", "Neon Postgres", "schema chat", "store")
    s.sep("A . connect, one socket per tab")
    s.on("ws")
    s.msg("web", "ws", "$connect wss://...?token=JWT", "ws")
    s.note("ws", "verify the token; a bad token gives 401 and nothing is stored", num=True)
    s.msg("ws", "ddb", "register(userId, connectionId), TTL 24 h")
    s.off("ws")
    s.fr("loop", "every 60 s while the tab is visible", "web", "ddb")
    s.msg("web", "ws", "heartbeat (also feeds presence)", "ws")
    s.msg("ws", "ddb", "refresh lastHeartbeat and TTL")
    s.end()
    s.sep("B . an event arrives from the realtime queue")
    s.on("rt")
    s.note("rt", "claim (eventId, 'realtime') in processed_events; a duplicate stops here", num=True)
    s.msg("rt", "ddb", "Query userId-index for memberIds\n(rows past their TTL are filtered out)")
    s.msg("rt", "web", "PostToConnection: MessageFrame, ReadFrame, ...", "async")
    s.note("rt", "410 Gone: forget(connectionId); the record still succeeds", num=True)
    s.off("rt")
    s.sep("C . typing never touches the bus")
    s.msg("web", "ws", "typing\n(at most 1 per 3 s; off in groups of 10+)", "ws")
    s.msg("ws", "web", "TypingFrame to the others; hidden after 3 s", "async")
    s.sep("D . the socket drops, then reopens")
    s.note("web", "retry after min(30000, 500 x 2^n) ms; on reopen run a sync", num=True)
    s.fr("loop", "while hasMore and nextSince moved forward", "web", "db")
    s.on("chat")
    s.msg("web", "chat", "GET /api/v1/sync?since=cursor&limit=100")
    s.on("db")
    s.msg("chat", "db", "live memberships JOIN messages\nWHERE greatest(seq, changed_seq) > cursor")
    s.msg("db", "chat", "new and changed messages, whole", "res")
    s.off("db")
    s.msg("chat", "web", "{items, nextSince, hasMore}", "res")
    s.off("chat")
    s.note("web", "merge by message id; save messages, then the cursor (IndexedDB)", num=True)
    s.end()
    out(s, "realtime")


def ai():
    s = Seq("ai", "AI translate and summarise",
            "chat decides who may ask and what text leaves; ai decides whether the call is allowed and paid for",
            "Take-away: no provider sees text before the kill switch, consent, cache and budget have said yes.")
    s.actor("web", "Web client", "", "client")
    s.actor("chat", "chat Lambda", "authorisation", "service")
    s.actor("ai", "ai Lambda", "guardrails", "service")
    s.actor("ssm", "SSM", "kill switches", "store")
    s.actor("pg", "Supabase PG", "schema ai", "store")
    s.actor("llm", "LLM provider", "dev: Google Gemini", "external")
    s.on("chat")
    s.msg("web", "chat", "POST /ai/translate\nor /ai/summarize")
    s.note("chat", "member? message above the join point? text only;\nsenders become Speaker 1..N", num=True)
    s.on("ai")
    s.msg("chat", "ai", "POST with service token,\n18 s client timeout")
    s.msg("ai", "ssm", "feature switch (30 s cache, fails closed)")
    s.msg("ai", "pg", "consent for (user, feature, provider)?\ncache by SHA-256 of the prompt")
    s.fr("alt", "cache hit", "web", "llm")
    s.note("pg", "return the cached text; no cost, no provider call", num=True)
    s.els("cache miss")
    s.msg("ai", "pg", "reserve the worst-case cost (rows locked);\ncaps 0.05 / 2 / 20 USD")
    s.msg("ai", "llm", "gemini-3.5-flash-lite, 12 s deadline,\nno retry after a timeout")
    s.msg("llm", "ai", "text + token counts", "res")
    s.msg("ai", "pg", "settle the real cost (or cancel);\ncache 24 h")
    s.end()
    s.msg("ai", "chat", "{text}; or 429 retryAfterSec,\n403 no consent, 503 switched off", "res")
    s.off("ai")
    s.msg("chat", "web", "translation or summary", "res")
    s.off("chat")
    out(s, "ai")


def deletion():
    s = Seq("deletion", "Account deletion saga (D-147)",
            "identity starts and finishes it; four services erase their own data and report back over the bus",
            "Take-away: the sign-in goes last, so a failed step leaves a banned account, not data without an owner.")
    s.actor("web", "Web client", "profile settings", "client")
    s.actor("id", "identity", "HTTP, relay, SQS", "service")
    s.actor("idb", "Supabase PG", "identity + auth", "store")
    s.actor("bus", "SNS + SQS", "event bus", "queue")
    s.actor("cons", "chat, analytics,", "notification", "service")
    s.actor("media", "media consumer", "+ S3 bucket", "service")
    s.on("id")
    s.msg("web", "id", "POST /me/deletion {email typed again}")
    s.on("idb")
    s.msg("id", "idb", "one transaction: anonymise profile, end contacts\nand blocks, ban sign-in, saga row, AccountDeleted\ninto identity.outbox")
    s.off("idb")
    s.msg("id", "web", "202; the client signs out", "res")
    s.off("id")
    s.sep("outbox relay, then every consumer queue")
    s.msg("id", "bus", "publish AccountDeleted", "async")
    s.msg("bus", "cons", "AccountDeleted", "async")
    s.msg("bus", "media", "AccountDeleted", "async")
    s.note("cons", "each erases its own data, idempotently: leave groups (ownership passes on),\nretract files, pseudonymise activity, drop inbox rows", num=True)
    s.note("media", "delete uploads/<id>/, avatars/users/<id>/", num=True)
    s.msg("cons", "bus", "AccountDeletionStepReported (done)", "async")
    s.msg("media", "bus", "StepReported (done)", "async")
    s.note("cons", "last receive (3rd) and still failing: report 'failed', the admin page shows 'blocked'", num=True)
    s.msg("bus", "id", "reports, on the identity queue", "async")
    s.on("id")
    s.on("idb")
    s.msg("id", "idb", "record the step under a row lock")
    s.fr("opt", "all four steps done", "web", "idb")
    s.msg("id", "idb", "DELETE FROM auth.users; saga completed")
    s.end()
    s.off("idb")
    s.off("id")
    out(s, "deletion")


FIGS = {"send": send, "realtime": realtime, "ai": ai, "deletion": deletion}

if __name__ == "__main__":
    for key in [a for a in sys.argv[1:] if not a.startswith("--")] or list(FIGS):
        FIGS[key]()
