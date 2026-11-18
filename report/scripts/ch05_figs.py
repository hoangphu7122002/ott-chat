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
STYLE["stored"] = dict(fill="#efebe9", stroke="#6d4c41", shape="round", dash="", width=2.4, pattern="p-custom", tag="STORED")
KIND_LABEL = {"client": "Client (browser)", "service": "Our code (Lambda)", "queue": "Queue, topic or bus",
              "store": "Data store", "external": "Vendor or managed service", "stored": "State kept in the database"}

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

    def on(self, a):
        self.ops.append(("on", a))

    def off(self, a):
        self.ops.append(("off", a))

    def fr(self, kind, label, a, b):
        self.ops.append(("fstart", kind, label, a, b))

    def els(self, label):
        self.ops.append(("felse", label))

    def end(self):
        self.ops.append(("fend",))

    # ---- layout
    @staticmethod
    def _nl(label):
        return label.count("\n") + 1

    def _h(self, op):
        if op[0] == "msg":
            return 26 + 19 * self._nl(op[3])
        if op[0] == "note":
            return 22 + 19 * self._nl(op[3])
        if op[0] in ("on", "off"):
            return 0
        if op[0] == "fstart":
            return 30
        if op[0] == "felse":
            return 32
        if op[0] == "fend":
            return 14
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
        # pass 1: activation bars and frames (behind the messages)
        cy = body_top + 6
        starts, frames = {}, []
        for op, h in zip(self.ops, rows):
            if op[0] == "on":
                starts[op[1]] = cy + 2
            elif op[0] == "off":
                y0 = starts.pop(op[1], None)
                if y0 is not None:
                    x = xs[op[1]]
                    self.out.append(f'<rect x="{x - 7}" y="{y0}" width="14" height="{cy - 2 - y0}" fill="#ffffff" stroke="{INK}" stroke-width="1.8"/>')
            elif op[0] == "fstart":
                frames.append(dict(kind=op[1], label=op[2], a=op[3], b=op[4], y0=cy + 4, elses=[]))
            elif op[0] == "felse":
                frames[-1]["elses"].append((cy + 6, op[1]))
            elif op[0] == "fend":
                f = frames.pop()
                xa, xb = sorted((xs[f["a"]], xs[f["b"]]))
                x0, x1 = max(10, xa - 78), min(W - 10, xb + 78)
                y1 = cy + 8
                self.out.append(f'<rect x="{x0}" y="{f["y0"]}" width="{x1 - x0}" height="{y1 - f["y0"]}" fill="none" stroke="#455a64" stroke-width="1.6" stroke-dasharray="9,5"/>')
                tw = text_w(f["kind"], 14.5, True) + 16
                self.out.append(f'<polygon points="{x0},{f["y0"]} {x0 + tw},{f["y0"]} {x0 + tw},{f["y0"] + 14} {x0 + tw - 9},{f["y0"] + 24} {x0},{f["y0"] + 24}" fill="#ffffff" stroke="#455a64" stroke-width="1.6"/>')
                self.text(x0 + 8, f["y0"] + 17, f["kind"], 14.5, "bold", "start", INK)
                self.text(x0 + tw + 10, f["y0"] + 18, f["label"], 14.5, "normal", "start", "#37474f", "italic")
                for ye, lab in f["elses"]:
                    self.out.append(f'<path d="M{x0},{ye} L{x1},{ye}" stroke="#455a64" stroke-width="1.4" stroke-dasharray="9,5" fill="none"/>')
                    self.text(x0 + 10, ye + 19, lab, 14.5, "normal", "start", "#37474f", "italic")
            cy += h
        cy = body_top + 6
        for op, h in zip(self.ops, rows):
            if op[0] in ("on", "off", "fstart", "felse", "fend"):
                cy += h
                continue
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

    def legend2(self, ly, kinds, arrows, has_note, klabels=None, alabels=None, note_label="Note on a step", numbers=True):
        self.text(44, ly, "What a box is", 18, "bold", "start", "#455a64")
        x = 44
        for k in kinds:
            lab = (klabels or {}).get(k, KIND_LABEL[k])
            w = max(text_w(lab, 15) + 30, text_w(STYLE[k]["tag"], 11.5, True) + 46)
            self.frame(k, x, ly + 14, w, 40)
            self.text(x + w / 2, ly + 39, lab, 15, halo=STYLE[k]["fill"] if STYLE[k]["pattern"] else None)
            self.tag(k, x, ly + 14, w, 40)
            x += w + 18
        if has_note:
            lab = note_label
            w = text_w(lab, 15) + 30
            self.out.append(f'<rect x="{x}" y="{ly + 14}" width="{w}" height="40" fill="#ffffff" stroke="#455a64" stroke-width="1.5" stroke-dasharray="1,4" stroke-linecap="round"/>')
            self.text(x + w / 2, ly + 39, lab, 15, style="italic", color="#37474f")
        ay = ly + 104
        self.text(44, ay, "What an arrow means", 18, "bold", "start", "#455a64")
        ax = 44
        for k in arrows:
            self.edge(k, [(ax + 4, ay + 33), (ax + 84, ay + 33)])
            lab = (alabels or {}).get(k, ARROW_LABEL[k])
            self.label(k, ax + 98, ay + 39, lab, anchor="start", plate=False, prefix=False)
            ax += 98 + text_w(lab, 14.5, ARROW[k]["bold"]) + 30
        self.text(44, ay + 92, self.take, 16, "bold", "start", "#37474f")
        if numbers and ax < W - 330:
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
    s.on("auth")
    s.msg("web", "auth", "signUp(email, password,\ndisplay_name)")
    s.on("pg")
    s.msg("auth", "pg", "INSERT auth.users")
    s.note("pg", "trigger on_auth_user_created inserts identity.profiles;\ntrigger profiles_outbox inserts identity.outbox (published_at NULL)", num=True)
    s.off("pg")
    s.msg("auth", "web", "session: JWT + refresh token", "res")
    s.off("auth")
    s.sep("B . every later call carries the JWT")
    s.on("api")
    s.msg("web", "api", "GET /api/v1/... + Bearer token")
    s.note("api", "verifyAccessToken: algorithm from the token header (HS256 secret or\nES256 JWKS, cached at cold start), issuer, expiry; no subject: 401", num=True)
    s.msg("api", "web", "401 when the token is expired", "res")
    s.off("api")
    s.note("web", "refreshSession() once, then replay the request", num=True)
    s.sep("C . copy the profile to the services that keep one (about 1 minute)")
    s.fr("loop", "every minute (EventBridge)", "pg", "bus")
    s.on("rel")
    s.on("pg")
    s.msg("rel", "pg", "SELECT ... WHERE published_at IS NULL\nFOR UPDATE SKIP LOCKED")
    s.msg("rel", "bus", "publish ProfileChanged", "async")
    s.msg("rel", "pg", "UPDATE outbox SET published_at")
    s.off("pg")
    s.off("rel")
    s.end()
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
    s.on("chat")
    s.msg("web", "chat", "POST /conversations/:id/messages\n{kind, body, clientMsgId}")
    s.note("chat", "sendMessage: member not removed; block check (direct chat);\nTier 1 banned-term check; media: HeadObject (flow 6)", num=True)
    s.on("db")
    s.msg("chat", "db", "INSERT chat.messages\nON CONFLICT (conversation_id, client_msg_id)")
    s.note("db", "seq: identity column; trigger messages_touch_summary\nupdates the conversation row in the same transaction", num=True)
    s.msg("db", "chat", "row with seq (a retry gets the first row)", "res")
    s.off("db")
    s.on("db")
    s.msg("chat", "db", "read memberIds and the MessageDto (enricher)")
    s.off("db")
    s.msg("chat", "sns", "Publish MessageSent (awaited, best-effort)")
    s.msg("chat", "web", "201 {message with seq}: status sent", "res")
    s.off("chat")
    s.sep("after the acknowledgement")
    s.on("q")
    s.msg("sns", "q", "raw delivery, at least once", "async")
    s.note("q", "each consumer claims (event_id, handler), acts, returns batchItemFailures;\nthe third failed receive moves the record to a DLQ with an alarm", num=True)
    s.off("q")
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
    s.on("ws")
    s.msg("c", "ws", "wss://...?token=JWT  ($connect)", "ws")
    s.note("ws", "verifyAccessToken; a missing or bad token gives 401 and nothing is registered", num=True)
    s.on("d")
    s.msg("ws", "d", "register(userId, connectionId, TTL)")
    s.off("d")
    s.off("ws")
    s.fr("loop", "every 60 s while the tab is visible", "c", "d")
    s.on("ws")
    s.msg("c", "ws", "heartbeat", "ws")
    s.on("d")
    s.msg("ws", "d", "recordHeartbeat: refresh lastHeartbeat and TTL")
    s.off("d")
    s.off("ws")
    s.end()
    s.sep("B . a MessageSent event arrives from SQS")
    s.on("r")
    s.on("pe")
    s.msg("r", "pe", "claim (eventId, 'realtime')\nON CONFLICT DO NOTHING")
    s.off("pe")
    s.on("d")
    s.msg("r", "d", "Query userId-index for memberIds\n(rows past their TTL are filtered out)")
    s.off("d")
    s.msg("r", "c", "PostToConnection: MessageFrame {message}\nto every device of every member", "async")
    s.fr("opt", "post failed, normally 410 Gone", "c", "r")
    s.note("r", "forget(connectionId); the event is not failed", num=True)
    s.end()
    s.off("r")
    s.sep("C . typing goes straight over the socket, never on the bus")
    s.on("ws")
    s.msg("c", "ws", "{type: typing, conversationId}", "ws")
    s.note("ws", "member check; tryRecordTyping: at most 1 per 3 s; silent in groups of\n10 or more; the typist is the connection's user, not a field", num=True)
    s.msg("ws", "c", "TypingFrame to the other members", "async")
    s.off("ws")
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
    s.on("web")
    s.msg("web", "idb", "load syncCursor; none yet: highest seq held")
    s.fr("loop", "while hasMore and nextSince moved forward", "web", "db")
    s.on("chat")
    s.msg("web", "chat", "GET /api/v1/sync?since=S&limit=100")
    s.on("db")
    s.msg("chat", "db", "live memberships JOIN messages\nWHERE greatest(seq, changed_seq) > S AND seq > joined_at_seq\nORDER BY that value LIMIT 101")
    s.msg("db", "chat", "rows (a changed message comes back whole)", "res")
    s.off("db")
    s.msg("chat", "web", "{items, nextSince, hasMore}", "res")
    s.off("chat")
    s.note("web", "foldSyncPage: merge by message id; a retracted or\nre-reacted message replaces its cached copy", num=True)
    s.msg("web", "idb", "saveMessages, then saveSyncCursor(nextSince)")
    s.note("web", "hasMore and nextSince moved forward: ask again from nextSince", num=True)
    s.end()
    s.on("chat")
    s.msg("web", "chat", "GET /conversations: drop what is no longer listed")
    s.off("chat")
    s.off("web")
    s.render(GRAY)


def receipts():
    s = Seq("read-receipts", "Flow 5 . Read receipts",
            "two columns per member, moved forward only; an advance is pushed to every member as a ReadFrame",
            "Take-away: cheap to write and monotone; a real advance costs one more event, and peers see it live.")
    s.actor("rd", "Reader SPA", "useReadReceipts", "client")
    s.actor("chat", "chat Lambda", "putReadPosition", "service")
    s.actor("db", "Neon PG", "conversation_members", "store")
    s.actor("q", "SNS, SQS", "realtime queue", "queue")
    s.actor("rt", "realtime Lambda", "announceRead", "service")
    s.actor("ot", "Other member SPA", "client", "client")
    s.note("rd", "highestVisibleSeq of what is on screen; wait 800 ms after the last scroll;\nsend only if it is above what was already sent", num=True)
    s.on("chat")
    s.msg("rd", "chat", "PUT /conversations/:id/read  {seq}")
    s.note("chat", "markDelivered(seq), then markRead(seq);\nboth refuse a caller who is not a live member", num=True)
    s.on("db")
    s.msg("chat", "db", "UPDATE last_delivered_seq = greatest(old, seq)\nUPDATE last_read_seq = greatest(old, seq)")
    s.off("db")
    s.msg("chat", "q", "Publish ReadAdvanced only if the mark moved\n(awaited, best-effort)")
    s.msg("chat", "rd", "204 No Content", "res")
    s.off("chat")
    s.sep("after the answer")
    s.on("rt")
    s.msg("q", "rt", "raw delivery, at least once", "async")
    s.note("rt", "claim (event_id, realtime); look up the connections of every member", num=True)
    s.msg("rt", "ot", "ReadFrame {conversationId, userId, lastReadSeq}", "ws")
    s.off("rt")
    s.note("ot", "seen by N = members other than the author with lastReadSeq >= seq", num=True)
    s.sep("fallback after a reconnect")
    s.on("chat")
    s.msg("ot", "chat", "GET /conversations/:id/members")
    s.msg("chat", "ot", "members, each with lastReadSeq", "res")
    s.off("chat")
    s.render(GRAY)


def deletion():
    s = Seq("account-deletion", "Flow 10 . Account deletion saga",
            "one local transaction starts it, four services erase their own data, the sign-in goes last",
            "Take-away: no transaction spans the stores, so every step is local and repeatable; the sign-in is removed last.")
    s.actor("web", "Web SPA", "profile settings", "client")
    s.actor("id", "identity Lambda", "deleteMyAccount", "service")
    s.actor("db", "Supabase PG", "identity, auth.users", "store")
    s.actor("bus", "Outbox relay, SNS", "every queue", "queue")
    s.actor("c4", "4 consumers", "chat, analytics, ...", "service")
    s.actor("ic", "identity consumer", "collects reports", "service")
    s.on("id")
    s.msg("web", "id", "POST /me/deletion  {confirmEmail}")
    s.note("id", "wrong email: 400, nothing written; admin account: 409;\nsaga already started: answer it again", num=True)
    s.on("db")
    s.msg("id", "db", "ONE transaction: anonymise profile, end contacts and blocks,\nban sign-in, insert saga row, INSERT identity.outbox AccountDeleted")
    s.off("db")
    s.msg("id", "web", "202 Accepted; the client signs out", "res")
    s.off("id")
    s.sep("the four steps")
    s.on("bus")
    s.msg("db", "bus", "relay publishes AccountDeleted", "async")
    s.msg("bus", "c4", "raw delivery to the four queues", "async")
    s.off("bus")
    s.on("c4")
    s.note("c4", "each erases or anonymises its own data and may repeat it safely;\nno processed_events claim", num=True)
    s.msg("c4", "ic", "AccountDeletionStepReported {step, done}", "async")
    s.off("c4")
    s.sep("collect and finish")
    s.on("ic")
    s.msg("ic", "db", "record the step under a row lock")
    s.fr("alt", "all four steps are done", "ic", "db")
    s.msg("ic", "db", "DELETE auth.users; saga completed (last)")
    s.els("a step reported failed on its last attempt")
    s.note("db", "status blocked, shown to an admin; an admin sends the\nrequest again and AccountDeleted is re-sent", num=True)
    s.end()
    s.off("ic")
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
    s.on("chat")
    s.msg("web", "chat", "POST .../media/upload-url\n{contentType, sizeBytes, filename}")
    s.msg("chat", "web", "presigned POST: key uploads/<userId>/<uuid>,\n5 min, content-length-range, Content-Type pinned", "res")
    s.off("chat")
    s.on("s3")
    s.msg("web", "s3", "POST the bytes directly (no Lambda)")
    s.off("s3")
    s.on("chat")
    s.msg("web", "chat", "POST .../messages {kind, media{key, ...}, clientMsgId}")
    s.on("s3")
    s.msg("chat", "s3", "HeadObject(key): exists, caller's prefix,\nreal content type and size")
    s.off("s3")
    s.on("db")
    s.msg("chat", "db", "INSERT message with media_key, media_meta")
    s.off("db")
    s.msg("chat", "web", "201 {message}", "res")
    s.off("chat")
    s.sep("viewing")
    s.on("chat")
    s.msg("web", "chat", "GET .../media/view-url?key=")
    s.note("chat", "member; key belongs to a live message here; its seq is above joined_at_seq", num=True)
    s.msg("chat", "web", "CloudFront signed URL, valid 2 h", "res")
    s.off("chat")
    s.on("cf")
    s.msg("web", "cf", "GET /uploads/...  Range: bytes=...")
    s.on("s3")
    s.msg("cf", "s3", "fetch through origin access control")
    s.off("s3")
    s.msg("cf", "web", "206 Partial Content", "res")
    s.off("cf")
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
    s.on("chat")
    s.msg("web", "chat", "POST .../messages")
    s.note("chat", "ContentPolicy.check(body): a Tier 1 term gives 403, nothing stored, nothing published", num=True)
    s.off("chat")
    s.sep("tier 2 . after the acknowledgement")
    s.on("mod")
    s.msg("bus", "mod", "MessageSent (preview, kind not system)", "async")
    s.on("pe")
    s.msg("mod", "pe", "hasProcessed(eventId, 'moderation')")
    s.off("pe")
    s.note("mod", "search the 140-character preview for a Tier 1 or Tier 2 term", num=True)
    s.fr("alt", "a banned term was found", "chat", "mod")
    s.on("chat")
    s.msg("mod", "chat", "PATCH .../messages/:id {reason}\nx-ott-service-token, through CloudFront")
    s.on("db")
    s.msg("chat", "db", "UPDATE ... SET retracted_at, reason\nWHERE retracted_at IS NULL")
    s.note("db", "trigger bump_message_changed_seq: changed_seq = nextval(seq)", num=True)
    s.off("db")
    s.msg("chat", "mod", "200 (404 counts as done)", "res")
    s.off("chat")
    s.end()
    s.on("pe")
    s.msg("mod", "pe", "markProcessed: act first, mark last")
    s.off("pe")
    s.off("mod")
    s.sep("how clients find out: no socket frame, they pull")
    s.on("chat")
    s.msg("web", "chat", "GET /sync?since=S  or a history page")
    s.msg("chat", "web", "the message as a retracted marker", "res")
    s.off("chat")
    s.render(GRAY)


def analytics():
    s = Seq("analytics-idempotency", "Flow 8 . Analytics and idempotency",
            "the same event may arrive twice; the counters move once",
            "Take-away: the claim and the counters share one transaction, so a replay cannot half-apply.")
    s.actor("q", "SQS queue", "analytics", "queue")
    s.actor("l", "analytics Lambda", "SQS consumer", "service")
    s.actor("db", "Neon PG", "schema analytics", "store")
    s.actor("dlq", "DLQ", "14 days + alarm", "queue")
    s.on("l")
    s.msg("q", "l", "batch of up to 10 records", "async")
    s.note("l", "parse each record; an unknown type or a system message is acknowledged as ignored", num=True)
    s.sep("rollup events: MessageSent, ReactionAdded (one transaction)")
    s.on("db")
    s.msg("l", "db", "BEGIN; INSERT processed_events\n(event_id, 'analytics') ON CONFLICT DO NOTHING")
    s.fr("alt", "no row inserted: duplicate", "l", "db")
    s.note("db", "nothing else is written; the event is acknowledged", num=True)
    s.els("a row was inserted: first delivery")
    s.msg("l", "db", "INSERT daily_user_activity ... ON CONFLICT DO UPDATE +1\nINSERT daily_conversation_activity ...; COMMIT")
    s.end()
    s.off("db")
    s.sep("directory events: ProfileChanged, AdminChanged, ConversationChanged")
    s.on("db")
    s.msg("l", "db", "upsert ... setWhere profile_at < occurredAt\n(no claim: newest wins)")
    s.off("db")
    s.sep("failure")
    s.msg("l", "q", "batchItemFailures: only the failed messageIds", "res")
    s.off("l")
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
    s.on("chat")
    s.msg("web", "chat", "POST /ai/translate\nor /ai/summarize")
    s.note("chat", "member; seq above joined_at_seq; drop retracted and non-text; senders become Speaker 1..N", num=True)
    s.on("ai")
    s.msg("chat", "ai", "POST /ai/generate, x-ott-service-token,\nvia CloudFront, 18 s timeout")
    s.msg("ai", "ssm", "feature flag (30 s cache, fail closed)")
    s.msg("ai", "pg", "consent for (user, feature, provider);\nresult_cache by SHA-256 of the prompt")
    s.fr("alt", "cache hit", "ai", "pg")
    s.note("pg", "return {text, cached: true}; no cost, no provider call", num=True)
    s.els("cache miss")
    s.msg("ai", "pg", "reserve worst-case cost (rows locked);\ncaps 0.05 USD per user, 2.00 USD per day")
    s.msg("ai", "llm", "generate: 12 s deadline,\nbounded retry, none on timeout")
    s.msg("llm", "ai", "text + token counts", "res")
    s.msg("ai", "pg", "settle real cost (or cancel); cache 24 h")
    s.end()
    s.msg("ai", "chat", "{text, cached}; 429 with retryAfterSec;\n403 no consent; 503 switched off", "res")
    s.off("ai")
    s.msg("chat", "web", "translation or summary (kept in memory only)", "res")
    s.off("chat")
    s.render(GRAY)




# ------------------------------------------------------------------------------------------------------------------
def _ring(c, x, y, final=False):
    c.out.append(f'<circle cx="{x}" cy="{y}" r="{17 if final else 10}" fill="{"#ffffff" if final else INK}" stroke="{INK}" stroke-width="2.4"/>')
    if final:
        c.out.append(f'<circle cx="{x}" cy="{y}" r="9" fill="{INK}"/>')


def eventflow():
    c = Seq("event-flow", "Event flow . one topic, one queue and one dead-letter queue per consumer",
            "who publishes which event, who receives it, and where a failing record ends up",
            "Take-away: every consumer gets every event; retries and the dead-letter queue are per consumer.")
    c.title(c.ttl, c.sub)
    ys = [190 + 94 * i for i in range(7)]
    mid = (ys[0] + ys[-1]) / 2 + 16
    # producers
    c.box(115, 300, "chat HTTP Lambda", ["MessageSent, MessageEdited,", "Reaction*, ReadAdvanced", "inline, best-effort"], "service", w=210, h=110, title_size=16)
    c.box(115, 460, "identity outbox relay", ["Profile, Admin, Block", "Changed, AccountDeleted;", "every minute"], "service", w=210, h=110, title_size=16)
    c.box(115, 620, "chat outbox relay", ["ConversationChanged;", "hourly, and woken", "after a change"], "service", w=210, h=110, title_size=16)
    # topic
    c.box(385, mid, "SNS", ["Standard", "topic", "raw", "delivery"], "queue", w=110, h=640, title_size=18)
    for y in (300, 460, 620):
        c.edge("path", [(222, y), (328, y)])
    c.label("path", 275, 286, "1", prefix=False)
    rows = [("realtime", ["MessageSent, Edited,", "Reaction*, ReadAdvanced"], "realtime Lambda", ["claim, then post frames"]),
            ("notification", ["MessageSent, ReactionAdded,", "AccountDeleted"], "notification Lambda", ["claim; erase on deletion"]),
            ("analytics", ["MessageSent, Reaction*,", "directory, AccountDeleted"], "analytics Lambda", ["claim + counters, one tx"]),
            ("moderation", ["MessageSent"], "moderation Lambda", ["act, then mark"]),
            ("chat", ["Profile/Admin/BlockChanged,", "AccountDeleted"], "chat consumer", ["newest wins; erase"]),
            ("identity", ["AccountDeletionStepReported"], "identity consumer", ["record step; sign-in last"]),
            ("media", ["AccountDeleted"], "media Lambda", ["delete objects, report"])]
    c.group(470, 118, 1085, ys[-1] + 90, "one SQS queue and one DLQ per consumer")
    for (q, qlines, l, llines), y in zip(rows, ys):
        c.box(590, y + 16, "SQS " + q, qlines, "queue", w=230, h=76, title_size=15, line_gap=19)
        c.box(930, y + 16, l, llines, "service", w=200, h=76, title_size=15, line_gap=19)
        c.edge("event", [(442, y + 16), (475, y + 16)])
        c.edge("event", [(705, y + 16), (830, y + 16)])
    c.label("event", 460, 176, "2", prefix=False)
    c.label("event", 768, 198, "3", prefix=False)
    yb = ys[-1] + 150
    c.box(590, yb, "dead-letter queues", ["14 days, redrive allow policy"], "queue", w=280, h=78, title_size=15)
    c.box(940, yb, "CloudWatch alarm", ["messages visible > 0"], "external", w=210, h=78, title_size=15)
    c.edge("event", [(590, ys[-1] + 54), (590, yb - 39)], "4  third failed receive", 600, yb - 52)
    c.edge("supply", [(530, yb - 39), (530, ys[-1] + 54)])
    c.label("supply", 520, yb - 50, "redrive", anchor="end", prefix=False)
    c.edge("event", [(730, yb), (835, yb)])
    c.label("event", 782, yb - 14, "5", prefix=False)
    c.legend2(yb + 70, ["service", "queue", "external"], ["path", "event", "supply"], False,
              klabels={"service": "Our code (Lambda)", "queue": "Topic or queue", "external": "Managed alarm"},
              alabels={"path": "publish a request", "event": "asynchronous delivery", "supply": "manual redrive"}, numbers=False)
    c.H = yb + 70 + 240
    c.save(str(FIG / "svg/fig-ch05-event-flow.svg"), str(FIG / "fig-ch05-event-flow.png"), "/tmp/ch05-gray-event-flow.png" if GRAY else None)
    shutil.copy(FIG / "fig-ch05-event-flow.png", FIG / "slides/fig-ch05-event-flow.png")
    print("wrote fig-ch05-event-flow")


def state_message():
    c = Seq("state-message", "State diagram . the status of a message",
            "client-only states on the left, stored states on the right; delivered and read move in one request",
            "Take-away: a message is sending until the server's row exists; after that only the database moves it.")
    c.title(c.ttl, c.sub)
    _ring(c, 52, 200)
    c.box(200, 200, "sending", ["drawn at once,", "no seq yet"], "client", w=150, h=88, title_size=16)
    c.box(200, 440, "failed", ["error shown,", "retry offered"], "client", w=150, h=88, title_size=16)
    c.group(380, 110, 1085, 300, "stored: chat.messages and conversation_members")
    c.box(480, 205, "sent", ["row with seq"], "stored", w=140, h=88, title_size=16)
    c.box(760, 205, "delivered", ["last_delivered_seq", ">= seq"], "stored", w=170, h=88, title_size=16)
    c.box(1000, 205, "read", ["last_read_seq", ">= seq"], "stored", w=140, h=88, title_size=16)
    c.box(760, 450, "retracted", ["retracted_at set, seq kept;", "changed_seq bumped"], "stored", w=250, h=88, title_size=16)
    c.edge("path", [(62, 200), (125, 200)])
    c.label("path", 94, 184, "send", prefix=False)
    c.edge("path", [(275, 200), (410, 200)])
    c.label("path", 342, 168, "201 or", prefix=False)
    c.label("path", 342, 186, "socket frame", prefix=False)
    c.edge("path", [(550, 205), (675, 205)])
    c.label("path", 612, 173, "PUT /read", prefix=False)
    c.label("path", 612, 191, "{seq}", prefix=False)
    c.edge("path", [(845, 205), (930, 205)])
    c.label("path", 888, 190, "same call", prefix=False)
    c.edge("path", [(160, 244), (160, 396)])
    c.label("path", 150, 325, "error,", anchor="end", prefix=False)
    c.label("path", 150, 343, "timeout", anchor="end", prefix=False)
    c.edge("event", [(240, 396), (240, 244)])
    c.label("event", 252, 325, "retry, same", anchor="start", prefix=False)
    c.label("event", 252, 343, "clientMsgId", anchor="start", prefix=False)
    c.edge("path", [(760, 300), (760, 406)])
    c.label("path", 772, 350, "retract by the sender or by moderation", anchor="start", prefix=False)
    c.out.append('<path d="M540,300 L540,330" stroke="none"/>')
    c.legend2(540, ["client", "stored"], ["path", "event"], False,
              klabels={"client": "State kept only in the browser", "stored": "State kept in the database"},
              alabels={"path": "transition", "event": "transition back (retry)"}, numbers=False)
    c.H = 540 + 240
    c.save(str(FIG / "svg/fig-ch05-state-message.svg"), str(FIG / "fig-ch05-state-message.png"), "/tmp/ch05-gray-state-message.png" if GRAY else None)
    shutil.copy(FIG / "fig-ch05-state-message.png", FIG / "slides/fig-ch05-state-message.png")
    print("wrote fig-ch05-state-message")


def state_socket():
    c = Seq("state-websocket", "State diagram . the life of a WebSocket connection",
            "the browser reconnects with backoff; the server keeps one DynamoDB item per connection",
            "Take-away: both sides forget a connection on their own, so a lost message is never waited for.")
    c.title(c.ttl, c.sub)
    c.group(20, 100, 1085, 360, "A . browser: chatSocket.ts")
    _ring(c, 62, 215)
    c.box(210, 215, "connecting", ["token read, wss opened"], "client", w=170, h=84, title_size=16)
    c.box(500, 215, "open", ["heartbeat every 60 s", "frames go to merge"], "client", w=190, h=96, title_size=16)
    c.box(790, 215, "closed", ["socket gone"], "client", w=150, h=84, title_size=16)
    c.box(990, 215, "backoff", ["wait 0.5 s * 2^n", "at most 30 s"], "client", w=170, h=96, title_size=16)
    _ring(c, 500, 335, final=True)
    c.edge("path", [(72, 215), (125, 215)])
    c.label("path", 98, 200, "connect()", prefix=False)
    c.edge("path", [(295, 215), (405, 215)])
    c.label("path", 350, 185, "onopen,", prefix=False)
    c.label("path", 350, 203, "attempt = 0", prefix=False)
    c.edge("path", [(595, 215), (715, 215)])
    c.label("path", 655, 185, "onclose or", prefix=False)
    c.label("path", 655, 203, "onerror", prefix=False)
    c.edge("path", [(865, 215), (905, 215)])
    c.edge("event", [(990, 167), (990, 128), (210, 128), (210, 173)])
    c.label("event", 600, 148, "timer fires: open() again; after a reopen: refetch, backfill, delta sync", prefix=False)
    c.edge("path", [(500, 263), (500, 317)])
    c.label("path", 512, 292, "disconnect(): sign-out", anchor="start", prefix=False)
    c.group(20, 395, 1085, 700, "B . server: one item in the DynamoDB table ott-connections")
    _ring(c, 62, 545)
    c.box(300, 545, "registered", ["connectionId, userId,", "expiresAt (TTL)"], "stored", w=200, h=96, title_size=16)
    c.box(700, 470, "forgotten", ["item deleted"], "stored", w=170, h=76, title_size=16)
    c.box(700, 625, "expired", ["ignored by every query;", "swept later"], "stored", w=230, h=84, title_size=16)
    _ring(c, 960, 625, final=True)
    _ring(c, 960, 470, final=True)
    c.edge("path", [(72, 545), (200, 545)])
    c.label("path", 136, 515, "$connect: JWT ok", prefix=False)
    c.edge("path", [(400, 520), (400, 470), (615, 470)])
    c.label("path", 508, 452, "$disconnect, or 410 Gone", prefix=False)
    c.edge("path", [(400, 570), (400, 625), (585, 625)])
    c.label("path", 490, 607, "no heartbeat before TTL", prefix=False)
    c.edge("path", [(785, 470), (943, 470)])
    c.edge("path", [(815, 625), (943, 625)])
    c.label("path", 880, 607, "TTL sweep", prefix=False)
    c.edge("event", [(300, 497), (300, 440), (260, 440), (260, 497)])
    c.label("event", 280, 425, "heartbeat: refresh TTL", prefix=False)
    c.legend2(735, ["client", "stored"], ["path", "event"], False,
              klabels={"client": "State in the browser", "stored": "State in DynamoDB"},
              alabels={"path": "transition", "event": "timer or repeated signal"}, numbers=False)
    c.H = 735 + 240
    c.save(str(FIG / "svg/fig-ch05-state-websocket.svg"), str(FIG / "fig-ch05-state-websocket.png"), "/tmp/ch05-gray-state-websocket.png" if GRAY else None)
    shutil.copy(FIG / "fig-ch05-state-websocket.png", FIG / "slides/fig-ch05-state-websocket.png")
    print("wrote fig-ch05-state-websocket")


FIGS = {"signup": signup, "send": send, "realtime": realtime, "sync": deltasync, "receipts": receipts, "media": media,
        "moderation": moderation, "analytics": analytics, "ai": ai, "deletion": deletion,
        "events": eventflow, "statemsg": state_message, "statews": state_socket}
GRAY = "--gray" in sys.argv

if __name__ == "__main__":
    names = [a for a in sys.argv[1:] if not a.startswith("--")]
    import subprocess
    import time
    for key in names or list(FIGS):
        for attempt in range(5):
            try:
                FIGS[key]()
                break
            except subprocess.CalledProcessError:
                time.sleep(3)  # another Chrome was holding the profile lock
