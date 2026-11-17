"""Chapter 5 figures: one numbered, typed-box sequence diagram per software-defined flow, in the servant-thesis kit style.

Run:   python3 report/scripts/ch05_figs.py [name ...]        (needs Google Chrome for the SVG -> PNG step)
Out:   report/figures/fig-ch05-<flow>.png        (report, 2x, about 2200 px wide)
       report/figures/svg/fig-ch05-<flow>.svg    (vector copy for slides)
       report/figures/slides/fig-ch05-<flow>.png (copy for slides)

Kit: report/scripts/servant_kit/kit.py. Box kinds differ by outline shape + border style + fill pattern + text tag
(CLIENT, SERVICE, QUEUE, STORE, EXTERNAL); arrow kinds differ by line style + head (request, reply, event, WebSocket).
A dotted frame is a note. Grayscale check: pass --gray to also write /tmp/ch05-gray-<flow>.png.
Every fact drawn here is traced in report/qa/05-factcheck.md.
"""
from __future__ import annotations

import shutil
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE / "servant_kit"))
import kit  # noqa: E402
from kit import ARROW, INK, STYLE, Canvas, text_w  # noqa: E402

FIG = HERE.parent / "figures"

# ---- ott-chat box kinds (each pair differs in at least two non-colour channels) ------------------------------------
STYLE["client"] = dict(fill="#eceff1", stroke="#455a64", shape="pill", dash="", width=1.6, pattern=None, tag="CLIENT")
STYLE["service"] = dict(fill="#e3f2fd", stroke="#1565c0", shape="square", dash="", width=3.0, pattern=None, tag="SERVICE")
STYLE["queue"] = dict(fill="#fff3c4", stroke="#f9a825", shape="chamfer", dash="", width=2.4, pattern="p-ai", tag="QUEUE")
STYLE["store"] = dict(fill="#efebe9", stroke="#6d4c41", shape="cyl", dash="", width=2.4, pattern="p-custom", tag="STORE")
STYLE["external"] = dict(fill="#ffebee", stroke="#c62828", shape="square", dash="14,4,2,4", width=2.2, pattern="p-reuse", tag="EXTERNAL")
KIND_LABEL = {"client": "Client (browser)", "service": "Our code (Lambda)", "queue": "Queue, topic or bus",
              "store": "Data store", "external": "Vendor or managed service"}

# ---- arrow kinds ---------------------------------------------------------------------------------------------------
ARROW["event"] = dict(col="#455a64", w=2.4, dash="12,7", head="hollow", both=False, prefix="", bold=False, italic=True)
ARROW["runtime"] = dict(ARROW["runtime"], prefix="")
ARROW_LABEL = {"path": "request (synchronous)", "supply": "reply", "event": "event (asynchronous)", "runtime": "open WebSocket, both ways"}
KIND_ARROW = {"req": "path", "res": "supply", "async": "event", "ws": "runtime"}

W = 1100
LEFT, RIGHT = 112, W - 112


class Seq(Canvas):
    def __init__(self, name, title, subtitle, takeaway):
        super().__init__(W, 100)
        self.name, self.ttl, self.sub, self.take = name, title, subtitle, takeaway
        self.actors: list[tuple] = []
        self.ops: list[tuple] = []
        self.n = 0
        self.warn: list[str] = []

    def actor(self, key, name, line, kind):
        self.actors.append((key, name, line, kind))

    def msg(self, a, b, label, kind="req"):
        self.n += 1
        self.ops.append(("msg", a, b, label, KIND_ARROW[kind], self.n))

    def note(self, a, label, b=None, num=False):
        if num:
            self.n += 1
        self.ops.append(("note", a, b or a, label, self.n if num else None))

    def sep(self, label):
        self.ops.append(("sep", label))

    # ---- layout
    @staticmethod
    def _nl(label):
        return label.count("\n") + 1

    def _h(self, op):
        if op[0] == "msg":
            return 26 + 19 * self._nl(op[3])
        if op[0] == "note":
            return 22 + 19 * self._nl(op[3])
        return 40

    def render(self, gray=False):
        n = len(self.actors)
        xs = {a[0]: LEFT + (RIGHT - LEFT) * i / (n - 1) for i, a in enumerate(self.actors)}
        bw = min(176, (RIGHT - LEFT) / (n - 1) - 12)
        top, bh = 112, 84
        y = top + bh / 2 + 26
        rows = [self._h(o) for o in self.ops]
        body_top = top + bh / 2 + 36
        body_bot = body_top + sum(rows) + 16
        legend_y = body_bot + 44
        self.H = int(legend_y + 240)
        self.out.clear()
        self.title(self.ttl, self.sub)
        # lifelines first, boxes on top
        for key, name, line, kind in self.actors:
            x = xs[key]
            self.out.append(f'<path d="M{x},{top + bh} L{x},{body_bot}" stroke="#90a4ae" stroke-width="1.6" stroke-dasharray="3,6" fill="none"/>')
        for key, name, line, kind in self.actors:
            self.box(xs[key], top + bh / 2, name, [line], kind, w=bw, h=bh, title_size=16, line_gap=20)
        cy = body_top + 6
        for op, h in zip(self.ops, rows):
            if op[0] == "sep":
                ym = cy + 22
                self.out.append(f'<path d="M30,{ym} L{W - 30},{ym}" stroke="#b0bec5" stroke-width="1.3" stroke-dasharray="1,5" stroke-linecap="round" fill="none"/>')
                tw = text_w(op[1], 15.5, True) + 18
                self.out.append(f'<rect x="40" y="{ym - 12}" width="{tw}" height="24" fill="#ffffff"/>')
                self.text(49, ym + 5, op[1], 15.5, "bold", "start", "#455a64")
            elif op[0] == "msg":
                _, a, b, label, ak, num = op
                xa, xb = xs[a], xs[b]
                ay = cy + h - 8
                self.edge(ak, [(xa + (0 if xa == xb else (6 if xb > xa else -6)), ay), (xb - (6 if xb > xa else -6), ay)])
                lines = (f"{num}  " + label).split("\n")
                for i, ln in enumerate(lines):
                    ly = ay - 9 - 19 * (len(lines) - 1 - i)
                    tx = (xa + xb) / 2
                    self.label(ak, tx, ly, ln, prefix=False)
                    tw = text_w(ln, 14.5, ARROW[ak]["bold"])
                    if tx - tw / 2 < 6 or tx + tw / 2 > W - 6:
                        self.warn.append(f"label off the figure: {ln!r}")
            else:
                _, a, b, label, num = op
                xa, xb = sorted((xs[a], xs[b]))
                lines = ((f"{num}  " if num else "") + label).split("\n")
                tw = max(text_w(l, 14.5) for l in lines) + 26
                span = max(tw, xb - xa + 2 * 60)
                cx = (xa + xb) / 2
                x0, x1 = cx - span / 2, cx + span / 2
                if x0 < 14:
                    x0, x1 = 14, 14 + span
                if x1 > W - 14:
                    x0, x1 = W - 14 - span, W - 14
                if x0 < 13:
                    self.warn.append(f"note too wide: {label!r}")
                hh = 14 + 19 * len(lines)
                y0 = cy + 6
                self.out.append(f'<rect x="{x0}" y="{y0}" width="{x1 - x0}" height="{hh}" fill="#ffffff" stroke="#455a64" stroke-width="1.5" stroke-dasharray="1,4" stroke-linecap="round"/>')
                for i, ln in enumerate(lines):
                    self.text((x0 + x1) / 2, y0 + 20 + 19 * i - 1, ln, 14.5, "normal", color="#37474f", style="italic")
            cy += h
        used_k = [k for k in KIND_LABEL if any(a[3] == k for a in self.actors)]
        used_a = [k for k in ("path", "supply", "event", "runtime") if any(o[0] == "msg" and o[4] == k for o in self.ops)]
        self.legend2(legend_y, used_k, used_a, any(o[0] == "note" for o in self.ops))
        FIG.mkdir(exist_ok=True)
        (FIG / "svg").mkdir(exist_ok=True)
        (FIG / "slides").mkdir(exist_ok=True)
        stem = f"fig-ch05-{self.name}"
        gray_png = f"/tmp/ch05-gray-{self.name}.png" if gray else None
        self.save(str(FIG / "svg" / f"{stem}.svg"), str(FIG / f"{stem}.png"), gray_png)
        shutil.copy(FIG / f"{stem}.png", FIG / "slides" / f"{stem}.png")
        print(f"wrote {stem}  ({W} x {self.H} px, {self.n} steps)")
        for w in self.warn:
            print("  WARN", w)

    def legend2(self, ly, kinds, arrows, has_note):
        self.text(44, ly, "What a box is", 18, "bold", "start", "#455a64")
        x = 44
        for k in kinds:
            lab = KIND_LABEL[k]
            w = max(text_w(lab, 15) + 30, text_w(STYLE[k]["tag"], 11.5, True) + 46)
            self.frame(k, x, ly + 14, w, 40)
            self.text(x + w / 2, ly + 39, lab, 15, halo=STYLE[k]["fill"] if STYLE[k]["pattern"] else None)
            self.tag(k, x, ly + 14, w, 40)
            x += w + 18
        if has_note:
            lab = "Note on a step"
            w = text_w(lab, 15) + 30
            self.out.append(f'<rect x="{x}" y="{ly + 14}" width="{w}" height="40" fill="#ffffff" stroke="#455a64" stroke-width="1.5" stroke-dasharray="1,4" stroke-linecap="round"/>')
            self.text(x + w / 2, ly + 39, lab, 15, style="italic", color="#37474f")
        ay = ly + 104
        self.text(44, ay, "What an arrow means", 18, "bold", "start", "#455a64")
        ax = 44
        for k in arrows:
            self.edge(k, [(ax + 4, ay + 33), (ax + 84, ay + 33)])
            lab = ARROW_LABEL[k]
            self.label(k, ax + 98, ay + 39, lab, anchor="start", plate=False, prefix=False)
            ax += 98 + text_w(lab, 14.5, ARROW[k]["bold"]) + 30
        self.text(44, ay + 92, self.take, 16, "bold", "start", "#37474f")
        if ax < W - 330:
            self.text(ax + 10, ay + 39, "numbers give the order of the steps", 14.5, "normal", "start", "#607d8b", "italic")


# ------------------------------------------------------------------------------------------------------------------
def signup():
    s = Seq("signup-signin", "Flow 1 . Sign-up and sign-in",
            "the profile row commits with the account; chat and analytics get a copy about a minute later",
            "Take-away: sign-up cannot leave an account without a profile.")
    s.actor("web", "Web SPA", "useAuth", "client")
    s.actor("auth", "Supabase Auth", "GoTrue", "external")
    s.actor("pg", "Supabase PG", "auth + identity", "store")
    s.actor("api", "API Lambda", "any /api/v1 route", "service")
    s.actor("rel", "Outbox relay", "identity, 1 min", "service")
    s.actor("bus", "SNS, SQS", "chat, analytics", "queue")
    s.sep("A . sign-up (a first Google sign-in takes the same path)")
    s.msg("web", "auth", "signUp(email, password,\ndisplay_name)")
    s.msg("auth", "pg", "INSERT auth.users")
    s.note("pg", "trigger on_auth_user_created inserts identity.profiles;\ntrigger profiles_outbox inserts identity.outbox (published_at NULL)", num=True)
    s.msg("auth", "web", "session: JWT + refresh token", "res")
    s.sep("B . every later call carries the JWT")
    s.msg("web", "api", "GET /api/v1/... + Bearer token")
    s.note("api", "verifyAccessToken: algorithm from the token header (HS256 secret or\nES256 JWKS, cached at cold start), issuer, expiry; no subject: 401", num=True)
    s.msg("api", "web", "401 when the token is expired", "res")
    s.note("web", "refreshSession() once, then replay the request", num=True)
    s.sep("C . copy the profile to the services that keep one (about 1 minute)")
    s.msg("rel", "pg", "SELECT ... WHERE published_at IS NULL\nFOR UPDATE SKIP LOCKED")
    s.msg("rel", "bus", "publish ProfileChanged", "async")
    s.msg("rel", "pg", "UPDATE outbox SET published_at")
    s.note("bus", "consumers upsert chat.users and analytics.users; the newest occurredAt wins", num=True)
    s.render(GRAY)


def send():
    s = Seq("send-message", "Flow 2 . Send a message",
            "store first, publish one event, answer; delivery to everyone else happens after the answer",
            "Take-away: the 201 means stored and published, not delivered.")
    s.actor("web", "Web SPA", "sender", "client")
    s.actor("chat", "chat Lambda", "ott-chat-dev", "service")
    s.actor("db", "Neon PG", "schema chat", "store")
    s.actor("sns", "SNS topic", "ott-events", "queue")
    s.actor("q", "4 SQS queues", "realtime, notification, ...", "queue")
    s.note("web", "draws the message as sending with a clientMsgId; one request at a time per conversation")
    s.msg("web", "chat", "POST /conversations/:id/messages\n{kind, body, clientMsgId}")
    s.note("chat", "sendMessage: member not removed; block check (direct chat);\nTier 1 banned-term check; media: HeadObject (flow 6)", num=True)
    s.msg("chat", "db", "INSERT chat.messages\nON CONFLICT (conversation_id, client_msg_id)")
    s.note("db", "seq: identity column; trigger messages_touch_summary\nupdates the conversation row in the same transaction", num=True)
    s.msg("db", "chat", "row with seq (a retry gets the first row)", "res")
    s.msg("chat", "db", "read memberIds and the MessageDto (enricher)")
    s.msg("chat", "sns", "Publish MessageSent (awaited, best-effort)")
    s.msg("chat", "web", "201 {message with seq}: status sent", "res")
    s.sep("after the acknowledgement")
    s.msg("sns", "q", "raw delivery, at least once", "async")
    s.note("q", "each consumer claims (event_id, handler), acts, returns batchItemFailures;\nthe third failed receive moves the record to a DLQ with an alarm", num=True)
    s.render(GRAY)


def realtime():
    s = Seq("realtime", "Flow 3 . Real-time delivery over WebSocket",
            "the socket is a delivery shortcut; the stored message stays the record",
            "Take-away: a dead socket loses a push, never a message.")
    s.actor("c", "Recipient SPA", "chatSocket", "client")
    s.actor("ws", "chat-ws Lambda", "behind API GW WS", "service")
    s.actor("d", "DynamoDB", "ott-connections", "store")
    s.actor("r", "realtime Lambda", "SQS consumer", "service")
    s.actor("pe", "processed_events", "(event_id, handler)", "store")
    s.sep("A . connect and stay registered")
    s.msg("c", "ws", "wss://...?token=JWT  ($connect)", "ws")
    s.note("ws", "verifyAccessToken; a missing or bad token gives 401 and nothing is registered", num=True)
    s.msg("ws", "d", "register(userId, connectionId, TTL)")
    s.msg("c", "ws", "heartbeat every 60 s while visible", "ws")
    s.msg("ws", "d", "recordHeartbeat: refresh lastHeartbeat and TTL")
    s.sep("B . a MessageSent event arrives from SQS")
    s.msg("r", "pe", "claim (eventId, 'realtime')\nON CONFLICT DO NOTHING")
    s.msg("r", "d", "Query userId-index for memberIds\n(rows past their TTL are filtered out)")
    s.msg("r", "c", "PostToConnection: MessageFrame {message}\nto every device of every member", "async")
    s.note("r", "410 Gone or any post error: forget(connectionId); the event is not failed", num=True)
    s.sep("C . typing goes straight over the socket, never on the bus")
    s.msg("c", "ws", "{type: typing, conversationId}", "ws")
    s.note("ws", "member check; tryRecordTyping: at most 1 per 3 s; silent in groups of\n10 or more; the typist is the connection's user, not a field", num=True)
    s.msg("ws", "c", "TypingFrame to the other members", "async")
    s.sep("D . the socket drops")
    s.note("c", "reconnect after 0.5 s, 1 s, 2 s ... capped at 30 s; on reopen: refetch the list,\nbackfill loaded conversations, run delta sync (flow 4)", num=True)
    s.render(GRAY)


def deltasync():
    s = Seq("delta-sync", "Flow 4 . Delta sync after being away",
            "trigger: socket reopened, browser online, or tab visible again; one run at a time",
            "Take-away: the cursor moves only from what the server returned, so a gap is refetched, not guessed.")
    s.actor("web", "Web SPA", "useSync", "client")
    s.actor("idb", "IndexedDB", "one per user", "store")
    s.actor("chat", "chat Lambda", "GET /sync", "service")
    s.actor("db", "Neon PG", "schema chat", "store")
    s.msg("web", "idb", "load syncCursor; none yet: highest seq held")
    s.msg("web", "chat", "GET /api/v1/sync?since=S&limit=100")
    s.msg("chat", "db", "live memberships JOIN messages\nWHERE greatest(seq, changed_seq) > S AND seq > joined_at_seq\nORDER BY that value LIMIT 101")
    s.msg("db", "chat", "rows (a changed message comes back whole)", "res")
    s.msg("chat", "web", "{items, nextSince, hasMore}", "res")
    s.note("web", "foldSyncPage: merge by message id; a retracted or\nre-reacted message replaces its cached copy", num=True)
    s.msg("web", "idb", "saveMessages, then saveSyncCursor(nextSince)")
    s.note("web", "hasMore and nextSince moved forward: ask again from nextSince", num=True)
    s.msg("web", "chat", "GET /conversations: drop what is no longer listed")
    s.render(GRAY)


def receipts():
    s = Seq("read-receipts", "Flow 5 . Read receipts",
            "two columns per member, moved forward only; peers pull them (the server sends no ReadFrame)",
            "Take-away: cheap to write and monotone, but peers see it only after a refetch.")
    s.actor("rd", "Reader SPA", "useReadReceipts", "client")
    s.actor("chat", "chat Lambda", "putReadPosition", "service")
    s.actor("db", "Neon PG", "conversation_members", "store")
    s.actor("ot", "Other member SPA", "client", "client")
    s.note("rd", "highestVisibleSeq of what is on screen; wait 800 ms after the last scroll;\nsend only if it is above what was already sent", num=True)
    s.msg("rd", "chat", "PUT /conversations/:id/read  {seq}")
    s.note("chat", "markDelivered(seq), then markRead(seq);\nboth refuse a caller who is not a live member", num=True)
    s.msg("chat", "db", "UPDATE last_delivered_seq = greatest(old, seq)\nUPDATE last_read_seq = greatest(old, seq)")
    s.msg("chat", "rd", "204 No Content", "res")
    s.sep("other members read the mark by pull")
    s.msg("ot", "chat", "GET /conversations/:id/members")
    s.msg("chat", "ot", "members, each with lastReadSeq", "res")
    s.note("ot", "seen by N = members other than the author with lastReadSeq >= seq", num=True)
    s.render(GRAY)


def media():
    s = Seq("media-upload", "Flow 6 . Media upload and playback",
            "bytes go browser to S3 and CloudFront to browser; the Lambda only signs and checks",
            "Take-away: no media byte passes through Lambda, and a key is checked before a message may point at it.")
    s.actor("web", "Web SPA", "attachMedia", "client")
    s.actor("chat", "chat Lambda", "ott-chat-dev", "service")
    s.actor("s3", "S3 media bucket", "private", "store")
    s.actor("db", "Neon PG", "schema chat", "store")
    s.actor("cf", "CloudFront", "/uploads/*", "external")
    s.note("web", "validate type and size against MEDIA_LIMITS; a video: poster frame drawn with a canvas", num=True)
    s.msg("web", "chat", "POST .../media/upload-url\n{contentType, sizeBytes, filename}")
    s.msg("chat", "web", "presigned POST: key uploads/<userId>/<uuid>,\n5 min, content-length-range, Content-Type pinned", "res")
    s.msg("web", "s3", "POST the bytes directly (no Lambda)")
    s.msg("web", "chat", "POST .../messages {kind, media{key, ...}, clientMsgId}")
    s.msg("chat", "s3", "HeadObject(key): exists, caller's prefix,\nreal content type and size")
    s.msg("chat", "db", "INSERT message with media_key, media_meta")
    s.msg("chat", "web", "201 {message}", "res")
    s.sep("viewing")
    s.msg("web", "chat", "GET .../media/view-url?key=")
    s.note("chat", "member; key belongs to a live message here; its seq is above joined_at_seq", num=True)
    s.msg("chat", "web", "CloudFront signed URL, valid 2 h", "res")
    s.msg("web", "cf", "GET /uploads/...  Range: bytes=...")
    s.msg("cf", "s3", "fetch through origin access control")
    s.msg("cf", "web", "206 Partial Content", "res")
    s.render(GRAY)


def moderation():
    s = Seq("moderation-retract", "Flow 7 . Moderation and retraction",
            "tier 1 refuses before the write; tier 2 retracts after it, and clients find out by pulling",
            "Take-away: moderation can be slow or down without touching sending; the price is a window.")
    s.actor("web", "Web SPA", "client", "client")
    s.actor("chat", "chat Lambda", "HTTP", "service")
    s.actor("db", "Neon PG", "schema chat", "store")
    s.actor("bus", "SNS, SQS", "moderation queue", "queue")
    s.actor("mod", "moderation", "SQS Lambda", "service")
    s.actor("pe", "processed_events", "(event_id, handler)", "store")
    s.sep("tier 1 . before the write")
    s.msg("web", "chat", "POST .../messages")
    s.note("chat", "ContentPolicy.check(body): a Tier 1 term gives 403, nothing stored, nothing published", num=True)
    s.sep("tier 2 . after the acknowledgement")
    s.msg("bus", "mod", "MessageSent (preview, kind not system)", "async")
    s.msg("mod", "pe", "hasProcessed(eventId, 'moderation')")
    s.note("mod", "search the 140-character preview for a Tier 1 or Tier 2 term", num=True)
    s.msg("mod", "chat", "PATCH .../messages/:id {reason}\nx-ott-service-token, through CloudFront")
    s.msg("chat", "db", "UPDATE ... SET retracted_at, reason\nWHERE retracted_at IS NULL")
    s.note("db", "trigger bump_message_changed_seq: changed_seq = nextval(seq)", num=True)
    s.msg("chat", "mod", "200 (404 counts as done)", "res")
    s.msg("mod", "pe", "markProcessed: act first, mark last")
    s.sep("how clients find out: no socket frame, they pull")
    s.msg("web", "chat", "GET /sync?since=S  or a history page")
    s.msg("chat", "web", "the message as a retracted marker", "res")
    s.render(GRAY)


def analytics():
    s = Seq("analytics-idempotency", "Flow 8 . Analytics and idempotency",
            "the same event may arrive twice; the counters move once",
            "Take-away: the claim and the counters share one transaction, so a replay cannot half-apply.")
    s.actor("q", "SQS queue", "analytics", "queue")
    s.actor("l", "analytics Lambda", "SQS consumer", "service")
    s.actor("db", "Neon PG", "schema analytics", "store")
    s.actor("dlq", "DLQ", "14 days + alarm", "queue")
    s.msg("q", "l", "batch of up to 10 records", "async")
    s.note("l", "parse each record; an unknown type or a system message is acknowledged as ignored", num=True)
    s.sep("rollup events: MessageSent, ReactionAdded (one transaction)")
    s.msg("l", "db", "BEGIN; INSERT processed_events\n(event_id, 'analytics') ON CONFLICT DO NOTHING")
    s.note("db", "no row inserted: duplicate, so nothing else is written", num=True)
    s.msg("l", "db", "INSERT daily_user_activity ... ON CONFLICT DO UPDATE +1\nINSERT daily_conversation_activity ...; COMMIT")
    s.sep("directory events: ProfileChanged, AdminChanged, ConversationChanged")
    s.msg("l", "db", "upsert ... setWhere profile_at < occurredAt\n(no claim: newest wins)")
    s.sep("failure")
    s.msg("l", "q", "batchItemFailures: only the failed messageIds", "res")
    s.msg("q", "dlq", "third failed receive: move to the DLQ", "async")
    s.render(GRAY)


def ai():
    s = Seq("ai-translate-summarise", "Flow 9 . AI translate and summarise",
            "chat decides who may ask and what text goes out; ai decides whether the call is allowed and paid for",
            "Take-away: every AI call passes the kill switch, consent, cache and budget before a provider sees text.")
    s.actor("web", "Web SPA", "client", "client")
    s.actor("chat", "chat Lambda", "authorisation", "service")
    s.actor("ai", "ai Lambda", "guardrails", "service")
    s.actor("ssm", "SSM", "kill switches", "store")
    s.actor("pg", "Supabase PG", "schema ai", "store")
    s.actor("llm", "LLM provider", "Gemini or OpenAI", "external")
    s.msg("web", "chat", "POST /ai/translate\nor /ai/summarize")
    s.note("chat", "member; seq above joined_at_seq; drop retracted and non-text; senders become Speaker 1..N", num=True)
    s.msg("chat", "ai", "POST /ai/generate, x-ott-service-token,\nvia CloudFront, 18 s timeout")
    s.msg("ai", "ssm", "feature flag (30 s cache, fail closed)")
    s.msg("ai", "pg", "consent for (user, feature, provider);\nresult_cache by SHA-256 of the prompt")
    s.note("pg", "cache hit: return {text, cached: true}, no cost", num=True)
    s.msg("ai", "pg", "reserve worst-case cost (rows locked);\ncaps 0.05 USD per user, 2.00 USD per day")
    s.msg("ai", "llm", "generate: 12 s deadline,\nbounded retry, none on timeout")
    s.msg("llm", "ai", "text + token counts", "res")
    s.msg("ai", "pg", "settle real cost (or cancel); cache 24 h")
    s.msg("ai", "chat", "{text, cached}; 429 with retryAfterSec;\n403 no consent; 503 switched off", "res")
    s.msg("chat", "web", "translation or summary (kept in memory only)", "res")
    s.render(GRAY)


FIGS = {"signup": signup, "send": send, "realtime": realtime, "sync": deltasync, "receipts": receipts, "media": media,
        "moderation": moderation, "analytics": analytics, "ai": ai}
GRAY = "--gray" in sys.argv

if __name__ == "__main__":
    names = [a for a in sys.argv[1:] if not a.startswith("--")]
    for key in names or list(FIGS):
        FIGS[key]()
