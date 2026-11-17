"""Chapter 5 figures: one sequence diagram per software-defined flow.

Run:  ~/Triton/.venv/bin/python report/scripts/ch05_figs.py [name ...]
Out:  report/figures/fig-ch05-<flow>.png   (report, about 1200 px wide)
      report/figures/svg/fig-ch05-<flow>.svg   (vector copy for slides)
      report/figures/slides/fig-ch05-<flow>.png   (300 dpi copy for slides)

Style (report/README.md "Figure style", same as Triton ch01/ch02): DejaVu Sans, rounded boxes with a dark outline,
light grey / cream / white fills, dark arrows, short italic notes, white background. Nothing depends on colour:
  service  grey rounded box, bold name         | client   white rounded box, dashed border (context)
  store    cream rounded box (database, queue, bus, bucket)
  request  solid arrow, filled head            | reply    dashed arrow, open head
  event    dotted arrow, filled head (asynchronous: queue or bus delivery)
Every fact in a diagram is traced in report/qa/05-factcheck.md.
"""
from __future__ import annotations

import sys
from pathlib import Path

import matplotlib

matplotlib.use("Agg")
import matplotlib.pyplot as plt  # noqa: E402
from matplotlib.patches import FancyArrowPatch, FancyBboxPatch  # noqa: E402

FIG = Path(__file__).resolve().parent.parent / "figures"
INK = "#333333"
GREY = "#666666"
CREAM = "#FFF7E6"
LIGHT = "#F2F2F2"
W = 6.8
FS_LABEL, FS_NAME, FS_TAG, FS_NOTE = 6.3, 6.9, 5.6, 6.0

plt.rcParams.update({"font.family": "DejaVu Sans", "svg.fonttype": "path", "figure.facecolor": "white", "savefig.facecolor": "white"})

FILL = {"client": "#FFFFFF", "svc": LIGHT, "store": CREAM}


class Seq:
    def __init__(self, name: str):
        self.name = name
        self.actors: list[tuple[str, str, str, str]] = []  # key, name, tag, kind
        self.ops: list[tuple] = []
        self.n = 0
        self.warn: list[str] = []

    def actor(self, key, name, tag, kind="svc"):
        self.actors.append((key, name, tag, kind))

    def msg(self, a, b, label, kind="req"):
        self.n += 1
        self.ops.append(("msg", a, b, label, kind, self.n))

    def note(self, a, label, b=None, num=False):
        if num:
            self.n += 1
        self.ops.append(("note", a, b or a, label, self.n if num else None))

    def sep(self, label):
        self.ops.append(("sep", label))

    # ---- geometry
    @staticmethod
    def _lines(label):
        return label.count("\n") + 1

    def _row_h(self, op):
        if op[0] == "msg":
            return 0.27 + 0.1 * (self._lines(op[3]) - 1) + (0.0 if op[1] != op[2] else 0.0)
        if op[0] == "note":
            return 0.16 + 0.095 * self._lines(op[3]) + 0.06
        return 0.27

    def render(self):
        n = len(self.actors)
        left, right = 0.62, W - 0.62
        xs = {a[0]: left + (right - left) * i / (n - 1) for i, a in enumerate(self.actors)}
        bw = min(1.08, (right - left) / (n - 1) - 0.1)
        head_h, top = 0.5, 0.06
        rows = [self._row_h(o) for o in self.ops]
        body = sum(rows) + 0.12
        legend_h = 0.3
        H = top + head_h + body + legend_h + 0.05
        fig = plt.figure(figsize=(W, H), dpi=176)
        ax = fig.add_axes([0, 0, 1, 1])
        ax.set_xlim(0, W)
        ax.set_ylim(H, 0)
        ax.axis("off")
        fig.canvas.draw()
        rend = fig.canvas.get_renderer()
        inv = ax.transData.inverted()

        def width_of(t):
            bb = t.get_window_extent(rend)
            (x0, _), (x1, _) = inv.transform([[bb.x0, bb.y0], [bb.x1, bb.y1]])
            return x1 - x0

        life_top, life_bot = top + head_h, top + head_h + body
        for key, name, tag, kind in self.actors:
            x = xs[key]
            ax.plot([x, x], [life_top, life_bot], color="#9A9A9A", lw=0.7, ls=(0, (3, 2.5)), zorder=1)
            ax.add_patch(FancyBboxPatch((x - bw / 2, top), bw, head_h, boxstyle="round,pad=0,rounding_size=0.07", fc=FILL[kind], ec=INK, lw=1.2,
                                        ls="--" if kind == "client" else "-", zorder=3))
            ax.text(x, top + head_h * 0.36, name, ha="center", va="center", fontsize=FS_NAME, fontweight="bold", zorder=4, linespacing=1.1)
            ax.text(x, top + head_h * 0.78, tag, ha="center", va="center", fontsize=FS_TAG, color=GREY, zorder=4)
            if width_of(ax.texts[-2]) > bw + 0.02:
                self.warn.append(f"actor name wider than box: {name!r}")

        y = life_top + 0.06
        for op, h in zip(self.ops, rows):
            kind = op[0]
            if kind == "sep":
                ym = y + h * 0.55
                ax.plot([0.12, W - 0.12], [ym, ym], color="#BBBBBB", lw=0.8, ls=(0, (1, 2)), zorder=1)
                t = ax.text(0.2, ym, " " + op[1] + " ", ha="left", va="center", fontsize=FS_NOTE + 0.3, style="italic", color=GREY, zorder=5,
                            bbox=dict(fc="white", ec="none", pad=0.8))
            elif kind == "msg":
                _, a, b, label, mk, num = op
                xa, xb = xs[a], xs[b]
                ay = y + h - 0.06
                ls = {"req": "-", "res": (0, (4, 2.5)), "async": (0, (1, 2))}[mk]
                style = {"req": "-|>", "res": "->", "async": "-|>"}[mk]
                if a == b:
                    raise ValueError("use note(num=True) for a self action")
                ax.add_patch(FancyArrowPatch((xa, ay), (xb, ay), arrowstyle=style, mutation_scale=7.5, lw=0.95, color=INK, ls=ls, shrinkA=0, shrinkB=0, zorder=5))
                t = ax.text((xa + xb) / 2, ay - 0.025, f"{num}  {label}", ha="center", va="bottom", fontsize=FS_LABEL, zorder=7, linespacing=1.12,
                            bbox=dict(fc="white", ec="none", pad=0.7))
                bb = t.get_window_extent(rend)
                (tx0, _), (tx1, _) = inv.transform([[bb.x0, bb.y0], [bb.x1, bb.y1]])
                if tx0 < 0.04 or tx1 > W - 0.04:
                    self.warn.append(f"label off the figure ({tx0:.2f}..{tx1:.2f}): {label!r}")
            elif kind == "note":
                _, a, b, label, num = op
                xa, xb = sorted((xs[a], xs[b]))
                text = (f"{num}  " if num else "") + label
                t = ax.text((xa + xb) / 2, y + h / 2, text, ha="center", va="center", fontsize=FS_NOTE, style="italic", zorder=7, linespacing=1.15)
                tw = width_of(t) + 0.14
                span = max(tw, xb - xa + 0.5)
                cx = (xa + xb) / 2
                x0, x1 = cx - span / 2, cx + span / 2
                if x0 < 0.05:
                    x1 += 0.05 - x0
                    x0 = 0.05
                if x1 > W - 0.05:
                    x0 -= x1 - (W - 0.05)
                    x1 = W - 0.05
                t.set_x((x0 + x1) / 2)
                ax.add_patch(FancyBboxPatch((x0, y + 0.03), x1 - x0, h - 0.06, boxstyle="round,pad=0,rounding_size=0.05", fc=CREAM, ec=INK, lw=0.8, zorder=6))
                if tw > W - 0.1:
                    self.warn.append(f"note wider than figure: {label!r}")
            y += h

        # legend
        ly = H - legend_h / 2 - 0.02
        x = 0.3
        for lab, ls, style in (("request", "-", "-|>"), ("reply", (0, (4, 2.5)), "->"), ("asynchronous event", (0, (1, 2)), "-|>")):
            ax.add_patch(FancyArrowPatch((x, ly), (x + 0.45, ly), arrowstyle=style, mutation_scale=7, lw=0.95, color=INK, ls=ls, shrinkA=0, shrinkB=0))
            ax.text(x + 0.52, ly, lab, fontsize=FS_NOTE, va="center", color=GREY)
            x += 0.52 + 0.058 * len(lab) + 0.3
        ax.add_patch(FancyBboxPatch((x, ly - 0.07), 0.3, 0.14, boxstyle="round,pad=0,rounding_size=0.03", fc=CREAM, ec=INK, lw=0.7))
        ax.text(x + 0.37, ly, "note or action on one component", fontsize=FS_NOTE, va="center", color=GREY)

        FIG.mkdir(exist_ok=True)
        (FIG / "svg").mkdir(exist_ok=True)
        (FIG / "slides").mkdir(exist_ok=True)
        stem = f"fig-ch05-{self.name}"
        fig.savefig(FIG / f"{stem}.png", dpi=176, bbox_inches=None, pad_inches=0)
        fig.savefig(FIG / "svg" / f"{stem}.svg", bbox_inches=None, pad_inches=0)
        fig.savefig(FIG / "slides" / f"{stem}.png", dpi=300, bbox_inches=None, pad_inches=0)
        plt.close(fig)
        print(f"wrote {stem}  ({W:.1f} x {H:.2f} in, {len(self.ops)} rows)")
        for w in self.warn:
            print("  WARN", w)


# ------------------------------------------------------------------------------------------------------------------
def signup():
    s = Seq("signup-signin")
    s.actor("web", "Web SPA", "client", "client")
    s.actor("auth", "Supabase Auth", "sign-in only", "svc")
    s.actor("pg", "Supabase PG", "auth + identity", "store")
    s.actor("api", "API Lambda", "any /api/v1 route", "svc")
    s.actor("rel", "Outbox relay", "identity, 1 min", "svc")
    s.actor("bus", "SNS, SQS", "chat, analytics", "store")
    s.sep("A. sign-up (email or Google; the same trigger runs)")
    s.msg("web", "auth", "signUp(email, password,\ndisplay_name)")
    s.msg("auth", "pg", "INSERT auth.users")
    s.note("pg", "trigger on_auth_user_created: INSERT identity.profiles;\ntrigger profiles_outbox: INSERT identity.outbox (published_at NULL)", num=True)
    s.msg("auth", "web", "session: JWT + refresh token", "res")
    s.sep("B. every later call carries the JWT")
    s.msg("web", "api", "GET /api/v1/... + Bearer")
    s.note("api", "verifyAccessToken: algorithm from the token header,\nHS256 secret or ES256 JWKS (cached at cold start), issuer, expiry", num=True)
    s.msg("api", "web", "401 if the token is expired", "res")
    s.note("web", "web refreshes the session once and replays the request", num=True)
    s.sep("C. copy the profile to the services that need it (about 1 min)")
    s.msg("rel", "pg", "SELECT outbox WHERE published_at IS NULL\nFOR UPDATE SKIP LOCKED")
    s.msg("rel", "bus", "publish ProfileChanged", "async")
    s.msg("rel", "pg", "UPDATE outbox SET published_at")
    s.note("bus", "consumers upsert chat.users and analytics.users, newest occurredAt wins", num=True)
    s.render()


def send():
    s = Seq("send-message")
    s.actor("web", "Web SPA", "sender", "client")
    s.actor("chat", "chat Lambda", "ott-chat-dev", "svc")
    s.actor("db", "Neon PG", "schema chat", "store")
    s.actor("sns", "SNS topic", "ott-events", "store")
    s.actor("q", "4 SQS queues", "realtime, notification,\nanalytics, moderation", "store")
    s.note("web", "draws the message as sending with a clientMsgId; one request at a time per conversation (send queue)")
    s.msg("web", "chat", "POST /conversations/:id/messages\n{kind, body, clientMsgId}")
    s.note("chat", "sendMessage: member not removed; block check (direct chat);\nTier 1 banned-term check; for media: HeadObject (flow 6)", num=True)
    s.msg("chat", "db", "INSERT chat.messages\nON CONFLICT (conversation_id, client_msg_id)")
    s.note("db", "seq from the table's identity column; trigger\nmessages_touch_summary updates the conversation row", num=True)
    s.msg("db", "chat", "row with seq (a retry returns the first row)", "res")
    s.msg("chat", "db", "read memberIds and the MessageDto (enricher)")
    s.msg("chat", "sns", "Publish MessageSent (awaited, best-effort)")
    s.msg("chat", "web", "201 {message with seq}: status sent", "res")
    s.sep("after the acknowledgement")
    s.msg("sns", "q", "raw delivery, at least once", "async")
    s.note("q", "each consumer claims (event_id, handler), acts, reports batchItemFailures;\n3 failed receives move the record to a DLQ with an alarm", num=True)
    s.render()


def realtime():
    s = Seq("realtime")
    s.actor("c", "Recipient SPA", "client", "client")
    s.actor("ws", "chat-ws Lambda", "behind API GW WS", "svc")
    s.actor("d", "DynamoDB", "ott-connections", "store")
    s.actor("r", "realtime Lambda", "SQS consumer", "svc")
    s.actor("pe", "processed_events", "(event_id, handler)", "store")
    s.sep("A. connect and stay registered")
    s.msg("c", "ws", "wss://...?token=JWT  ($connect)")
    s.note("ws", "verifyAccessToken; no token or bad token: 401, nothing registered", num=True)
    s.msg("ws", "d", "register(userId, connectionId, TTL)")
    s.msg("c", "ws", "heartbeat every 60 s while visible")
    s.msg("ws", "d", "recordHeartbeat: refresh lastHeartbeat, TTL")
    s.sep("B. a MessageSent event arrives from SQS")
    s.msg("r", "pe", "claim (eventId, 'realtime')\nON CONFLICT DO NOTHING")
    s.msg("r", "d", "Query userId-index for memberIds\n(rows past their TTL filtered out)")
    s.msg("r", "c", "PostToConnection: MessageFrame {message}\nto every device of every member", "async")
    s.note("r", "410 Gone or any post error: forget(connectionId); the event is not failed", num=True)
    s.sep("C. typing: straight over the socket, never on the bus")
    s.msg("c", "ws", "{type: typing, conversationId}")
    s.note("ws", "member check; tryRecordTyping: at most 1 per 3 s;\nsilent in groups of 10 or more; userId taken from the connection", num=True)
    s.msg("ws", "c", "TypingFrame to the other members", "async")
    s.sep("D. the socket drops")
    s.note("c", "reconnect after 0.5 s, 1 s, 2 s ... capped at 30 s; on reopen: refetch the list,\nbackfill loaded conversations, run delta sync (flow 4)", num=True)
    s.render()


def deltasync():
    s = Seq("delta-sync")
    s.actor("web", "Web SPA", "useSync", "client")
    s.actor("idb", "IndexedDB", "one per user", "store")
    s.actor("chat", "chat Lambda", "GET /sync", "svc")
    s.actor("db", "Neon PG", "schema chat", "store")
    s.sep("trigger: socket reopened, browser online, tab visible again (one run at a time)")
    s.msg("web", "idb", "load syncCursor; none yet: the highest seq held")
    s.msg("web", "chat", "GET /api/v1/sync?since=S&limit=100")
    s.msg("chat", "db", "live memberships JOIN messages\nWHERE greatest(seq, changed_seq) > S AND seq > joined_at_seq\nORDER BY that value LIMIT 101")
    s.msg("db", "chat", "rows (a changed message comes back whole)", "res")
    s.msg("chat", "web", "{items, nextSince, hasMore}", "res")
    s.note("web", "foldSyncPage: merge by message id; a retracted or\nre-reacted message replaces its cached copy", num=True)
    s.msg("web", "idb", "saveMessages, then saveSyncCursor(nextSince)")
    s.note("web", "hasMore and nextSince moved forward: ask again from nextSince", num=True)
    s.msg("web", "chat", "GET /conversations: drop what is no longer listed")
    s.render()


def receipts():
    s = Seq("read-receipts")
    s.actor("rd", "Reader SPA", "useReadReceipts", "client")
    s.actor("chat", "chat Lambda", "putReadPosition", "svc")
    s.actor("db", "Neon PG", "conversation_members", "store")
    s.actor("ot", "Other member SPA", "client", "client")
    s.note("rd", "highestVisibleSeq of what is on screen; wait 800 ms after the last scroll;\nsend only if it is above what was already sent", num=True)
    s.msg("rd", "chat", "PUT /conversations/:id/read  {seq}")
    s.note("chat", "markDelivered(seq), then markRead(seq);\nboth refuse a caller who is not a live member", num=True)
    s.msg("chat", "db", "UPDATE last_delivered_seq = greatest(old, seq)\nUPDATE last_read_seq = greatest(old, seq)")
    s.msg("chat", "rd", "204 No Content", "res")
    s.sep("other members read the mark by pull; no ReadFrame is sent on main")
    s.msg("ot", "chat", "GET /conversations/:id/members")
    s.msg("chat", "ot", "members, each with lastReadSeq", "res")
    s.note("ot", "seen by N = members other than the author with lastReadSeq >= seq", num=True)
    s.render()


def media():
    s = Seq("media-upload")
    s.actor("web", "Web SPA", "client", "client")
    s.actor("chat", "chat Lambda", "ott-chat-dev", "svc")
    s.actor("s3", "S3 media bucket", "private", "store")
    s.actor("db", "Neon PG", "schema chat", "store")
    s.actor("cf", "CloudFront", "/uploads/*", "svc")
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
    s.note("chat", "member; key in this conversation; seq above joined_at_seq", num=True)
    s.msg("chat", "web", "CloudFront signed URL, valid 2 h", "res")
    s.msg("web", "cf", "GET /uploads/...  Range: bytes=...")
    s.msg("cf", "s3", "fetch through origin access control")
    s.msg("cf", "web", "206 Partial Content", "res")
    s.render()


def moderation():
    s = Seq("moderation-retract")
    s.actor("web", "Web SPA", "client", "client")
    s.actor("chat", "chat Lambda", "HTTP", "svc")
    s.actor("db", "Neon PG", "schema chat", "store")
    s.actor("bus", "SNS, SQS", "moderation queue", "store")
    s.actor("mod", "moderation", "SQS Lambda", "svc")
    s.actor("pe", "processed_events", "(event_id, handler)", "store")
    s.sep("tier 1: before the write")
    s.msg("web", "chat", "POST .../messages")
    s.note("chat", "ContentPolicy.check(body): a Tier 1 term gives 403, nothing stored, nothing published", num=True)
    s.sep("tier 2: after the acknowledgement")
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
    s.render()


def analytics():
    s = Seq("analytics-idempotency")
    s.actor("q", "SQS queue", "analytics", "store")
    s.actor("l", "analytics Lambda", "SQS consumer", "svc")
    s.actor("db", "Neon PG", "schema analytics", "store")
    s.actor("dlq", "DLQ", "14 days + alarm", "store")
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
    s.render()


def ai():
    s = Seq("ai-translate-summarise")
    s.actor("web", "Web SPA", "client", "client")
    s.actor("chat", "chat Lambda", "authorisation", "svc")
    s.actor("ai", "ai Lambda", "guardrails", "svc")
    s.actor("ssm", "SSM", "kill switches", "store")
    s.actor("pg", "Supabase PG", "schema ai", "store")
    s.actor("llm", "LLM provider", "Gemini or OpenAI", "client")
    s.msg("web", "chat", "POST /ai/translate\nor /ai/summarize")
    s.note("chat", "member; seq above joined_at_seq; drop retracted and non-text; senders become Speaker 1..N", num=True)
    s.msg("chat", "ai", "POST /ai/generate, x-ott-service-token,\nvia CloudFront, 18 s timeout")
    s.msg("ai", "ssm", "feature flag (30 s cache, fail closed)")
    s.msg("ai", "pg", "consent for (user, feature, provider);\nresult_cache by SHA-256 of the prompt")
    s.note("pg", "cache hit: return {text, cached: true}, no cost", num=True)
    s.msg("ai", "pg", "reserve worst-case cost (rows locked);\ncaps 0.05 USD per user, 2.00 USD per day")
    s.msg("ai", "llm", "generate: 12 s deadline,\nbounded retry, no retry on timeout")
    s.msg("llm", "ai", "text + token counts", "res")
    s.msg("ai", "pg", "settle real cost (or cancel); cache 24 h")
    s.msg("ai", "chat", "{text, cached}; 429 with retryAfterSec;\n403 no consent; 503 switched off", "res")
    s.msg("chat", "web", "translation or summary (kept in memory only)", "res")
    s.render()


FIGS = {"signup": signup, "send": send, "realtime": realtime, "sync": deltasync, "receipts": receipts, "media": media,
        "moderation": moderation, "analytics": analytics, "ai": ai}

if __name__ == "__main__":
    for key in (sys.argv[1:] or list(FIGS)):
        FIGS[key]()
