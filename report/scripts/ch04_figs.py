"""Chapter 4 figures.   python3 report/scripts/ch04_figs.py [name ...]   (needs Google Chrome, see servant_kit/kit.py)
Out: report/figures/fig-ch04-<name>.png.  Numbers come from report/data/ch04-tables.csv (run ch04_schema.py first) and
report/data/ch07-components.csv (run ch07_imports.py first); each figure says in report/qa/04-factcheck.md where its facts are from.
"""
from __future__ import annotations

import csv
import sys

import ott_graph as g
from ott_kit_c467 import Fig, titled

DATA = g.ROOT / "report" / "data"
TABLES = {(r["schema"], r["table"]): r for r in csv.DictReader(open(DATA / "ch04-tables.csv"))}
N = {s: sum(1 for (sc, _t) in TABLES if sc == s) for s in {sc for sc, _ in TABLES}}


def fig_ownership():
    c = titled(1000, 700, "4.1", "Which service writes which schema",
               "three PostgreSQL databases; each service writes only its own schema (D-06, D-129)")
    c.group(25, 125, 540, 340, "Supabase PostgreSQL")
    c.group(578, 125, 780, 340, "Neon ott-chat-dev")
    c.group(805, 125, 975, 340, "Neon ott-analytics-dev")
    sy = 232  # schema row
    c.card(82, sy, 104, 128, "identity", [f"{N['identity']} tables", "incl. outbox"], "store", ts=17, ls=14)
    c.card(197, sy, 104, 128, "notification", [f"{N['notification']} table"], "store", ts=16, ls=14)
    c.card(312, sy, 104, 128, "ai", [f"{N['ai']} tables"], "store", ts=17, ls=14)
    c.card(450, sy, 150, 128, "public", ["processed_events", "(the ledger)"], "store", ts=17, ls=14)
    c.card(679, sy, 180, 128, "chat", [f"{N['chat']} tables incl. outbox", "and copies of", "users and blocks"], "store", ts=17, ls=14)
    c.card(890, sy, 150, 128, "analytics", [f"{N['analytics']} tables incl.", "copies of users and", "conversations"], "store", ts=17, ls=14)
    y_s = 470
    for name, x, w in [("identity", 82, 100), ("notification", 190, 100), ("ai", 300, 64), ("moderation", 385, 96), ("realtime", 484, 84),
                       ("media", 572, 70), ("chat", 679, 120), ("analytics", 890, 120)]:
        c.card(x, y_s, w, 62, name, [], "service", tag=False, ts=17 if name != "notification" else 15)
    for x in (82, 190, 300, 679, 890):
        c.edge("path", [(x, y_s - 32), (x, sy + 66)])
    c.label("path", 130, 380, "writes", plate=True)
    c.edge("supply", [(385, y_s - 32), (385, sy + 66)])
    c.edge("supply", [(484, y_s - 32), (484, sy + 66)])
    c.note(497, 400, "claim a row", anchor="start")
    c.finish(575,
             [("service", "service (code we wrote)", "SERVICE"), ("store", "database schema", "STORE")],
             [("path", "writes its own schema"), ("supply", "reads or claims, never owns")],
             "five services own a schema; moderation and realtime only claim events in the shared ledger, and media owns no table.")
    c.out_png("fig-ch04-ownership.png")


def comp_counts():
    rows = list(csv.DictReader(open(DATA / "ch07-components.csv")))
    out: dict[str, dict[str, int]] = {}
    for r in rows:
        if "/" not in r["component"]:
            continue
        svc, layer = r["component"].split("/", 1)
        if svc not in ("ai", "analytics", "chat", "identity", "media", "moderation", "notification", "realtime"):
            continue
        key = "adapters" if layer.startswith("adapters") else layer
        out.setdefault(svc, {}).setdefault(key, 0)
        out[svc][key] += int(r["files"])
    return out


def fig_partition():
    cc = comp_counts()
    svcs = ["chat", "identity", "ai", "analytics", "notification", "realtime", "moderation", "media"]
    c = titled(1000, 700, "4.2", "Eight services, five layers each",
               "services partition the system by domain; the layers inside a service partition it technically (source files, tests excluded)")
    x0, dx = 200, 100
    rows = [("contract", "contract", "contract"), ("domain", "domain", "domain"), ("application", "application", "usecase"),
            ("adapters", "adapters", "adapter"), ("entrypoints", "entrypoints", "entry")]
    for j, s in enumerate(svcs):
        tot = sum(cc[s].values())
        c.text(x0 + j * dx, 120, s, 15.5, "bold")
        c.text(x0 + j * dx, 142, f"{tot} files", 14, color="#455a64")
    for i, (lab, key, kind) in enumerate(rows):
        y = 200 + i * 68
        c.text(40, y + 6, lab, 17, "bold", "start")
        for j, s in enumerate(svcs):
            n = cc[s].get(key, 0)
            if n:
                c.card(x0 + j * dx, y, 84, 50, str(n), [], kind, tag=False, ts=19)
            else:
                c.text(x0 + j * dx, y + 6, "none", 14, color="#78909c", style="italic")
    c.out.append('<path d="M 70 168 L 70 168" />')
    c.finish(560,
             [("contract", "contract: public types and events", "CONTRACT"), ("domain", "domain: pure rules", "DOMAIN"),
              ("usecase", "application: use cases and ports", "USE CASE"), ("adapter", "adapters: HTTP, SQS, stores", "ADAPTER"),
              ("entry", "entrypoints: one per Lambda", "ENTRYPOINT")],
             [],
             f"chat holds {sum(cc['chat'].values())} of the {sum(sum(v.values()) for v in cc.values())} service files and media {sum(cc['media'].values())}; the layered shape repeats in all eight.")
    c.out_png("fig-ch04-partition.png")


def fig_outbox():
    c = titled(1000, 560, "4.3", "Transactional outbox: identity to chat",
               "the event is written in the same transaction as the change, then relayed by a scheduled Lambda (D-130; every minute for identity)")
    c.card(95, 175, 150, 70, "client", ["edits profile"], "client", ts=17)
    c.card(315, 175, 170, 70, "identity HTTP", ["Lambda"], "service", ts=17)
    c.card(615, 175, 250, 120, "identity schema", ["profiles row + outbox row", "written by a trigger", "in one transaction"], "store", ts=17, ls=14)
    c.edge("path", [(170, 175), (230, 175)], "", 0, 0)
    c.label("path", 200, 160, "1", plate=False)
    c.edge("path", [(400, 175), (490, 175)])
    c.label("path", 445, 160, "2 TX", plate=False)
    c.card(120, 420, 170, 74, "outbox relay", ["Lambda, every 1 min"], "service", ts=17)
    c.card(330, 420, 150, 74, "SNS topic", ["ott-events-dev"], "queue", ts=17)
    c.card(535, 420, 160, 74, "SQS queue", ["chat, with DLQ"], "queue", ts=17)
    c.card(735, 420, 150, 74, "chat consumer", ["Lambda"], "service", ts=17)
    c.card(920, 420, 120, 74, "chat.users", ["copy"], "store", ts=17, ls=14)
    # store -> relay (poll)
    c.edge("supply", [(615, 236), (615, 300), (120, 300), (120, 382)])
    c.label("supply", 365, 295, "3 read rows with published_at null", plate=True, prefix=False)
    c.edge("event", [(205, 420), (253, 420)])
    c.label("event", 229, 400, "4", plate=False)
    c.edge("event", [(405, 420), (453, 420)])
    c.edge("event", [(615, 420), (660, 420)])
    c.edge("path", [(810, 420), (858, 420)])
    c.label("path", 834, 400, "5", plate=False)
    c.note(520, 492, "SNS to SQS: raw delivery, at least once", size=15)
    c.note(850, 492, "upsert only if occurredAt is newer", size=15, anchor="middle")
    c.finish(535,
             [("service", "code we wrote", "SERVICE"), ("store", "data at rest", "STORE"), ("queue", "managed queue or topic", "QUEUE"),
              ("client", "browser or app", "CLIENT")],
             [("path", "call or write"), ("event", "asynchronous event"), ("supply", "polling read")],
             "a crash between publish and mark publishes twice, so every consumer applies the snapshot newest-wins.")
    c.out_png("fig-ch04-outbox.png")


def _rows(tc, schema, table, spec):
    """spec: list of (key, column, label or None); every column is checked against the migrations."""
    cols = tc[f"{schema}.{table}"]["columns"]
    pk = tc[f"{schema}.{table}"]["pk"]
    out = []
    for key, col, label in spec:
        assert col in cols, f"{schema}.{table} has no column {col}"
        if key == "PK":
            assert col in pk, f"{col} is not part of the primary key of {schema}.{table}"
        out.append((key, label or col))
    return out


def fig_erd_chat():
    import ch04_schema as sch
    from ott_kit_c467 import titled_n
    tc, _ = sch.parse()
    c = titled_n(1000, 990, "4.4", "ER diagram of the chat schema",
                 "Neon ott-chat-dev; dashed lines are logical references, since the schema has no foreign key (D-104)")
    R = lambda t, spec: _rows(tc, "chat", t, spec)  # noqa: E731
    ent = {}
    ent["conversations"] = c.entity(30, 110, 290, "conversations", R("conversations", [("PK", "id", None), ("UK", "direct_key", None), ("", "kind", None), ("", "name", None), ("", "owner_id", None), ("", "pinned_message_id", None), ("", "deleted_at", None)]))
    ent["members"] = c.entity(380, 110, 300, "conversation_members", R("conversation_members", [("PK", "conversation_id", None), ("PK", "user_id", None), ("", "role", None), ("", "joined_at_seq", None), ("", "last_read_seq", None), ("", "last_delivered_seq", None), ("", "pinned_at", None), ("", "muted_at", None), ("", "deleted_at", None)]))
    ent["users"] = c.entity(725, 110, 250, "users (copy)", R("users", [("PK", "id", None), ("", "display_name", None), ("", "is_admin", None), ("", "profile_at", None), ("", "admin_at", None)]))
    ent["messages"] = c.entity(30, 400, 290, "messages", R("messages", [("PK", "id", None), ("", "conversation_id", None), ("", "sender_id", None), ("UK", "seq", "seq (identity)"), ("UK", "client_msg_id", "client_msg_id (+ conv.)"), ("", "reply_to_id", None), ("", "forwarded_from_id", None), ("", "mentions", None), ("", "edited_at", None), ("", "retracted_at", None), ("", "deleted_at", None)]))
    ent["reactions"] = c.entity(380, 400, 300, "reactions", R("reactions", [("PK", "message_id", None), ("PK", "user_id", None), ("", "reaction", None)]))
    ent["blocks"] = c.entity(725, 400, 250, "blocks (copy)", R("blocks", [("PK", "blocker_id", None), ("PK", "blocked_id", None), ("", "deleted_at", None), ("", "source_at", None)]))
    ent["outbox"] = c.entity(725, 590, 250, "outbox", R("outbox", [("PK", "event_id", None), ("", "type", None), ("", "payload", None), ("", "published_at", None)]))
    # members -> conversations (many at members, one at conversations)
    c.poly([(380, 160), (320, 160)], "9,6"); c.crow(380, 160, 1, 0); c.bar(320, 160, -1, 0)
    c.plate(350, 143, "conversation_id", 13.5)
    # messages -> conversations (vertical)
    x, y, w, h = ent["conversations"]
    c.poly([(175, 400), (175, y + h)], "9,6"); c.crow(175, 400, 0, 1); c.bar(175, y + h, 0, -1)
    c.plate(175, 350, "conversation_id", 13.5)
    # reactions -> messages
    c.poly([(380, 450), (320, 450)], "9,6"); c.crow(380, 450, 1, 0); c.bar(320, 450, -1, 0)
    c.plate(350, 433, "message_id", 13.5)
    # members -> users
    c.poly([(680, 160), (725, 160)], "9,6"); c.crow(680, 160, -1, 0); c.bar(725, 160, 1, 0)
    c.plate(702, 143, "user_id", 13.5)
    c.text(520, 760, "messages.sender_id, reactions.user_id and blocks.blocker_id,", 14, "normal", "middle", "#37474f", "italic")
    c.text(520, 780, "blocked_id also name users.id (lines omitted)", 14, "normal", "middle", "#37474f", "italic")
    c.text(520, 805, "pinned_message_id, reply_to_id and forwarded_from_id also name messages.id", 14, "normal", "middle", "#37474f", "italic")
    c.text(350, 845, "unique (conversation_id, client_msg_id) makes a resend idempotent (D-08)", 14, "normal", "middle", "#37474f", "italic")
    c.legend_er(895, "the database enforces keys and uniques only; deleted_at, never a hard delete, keeps each reference resolvable.")
    c.out_png("fig-ch04-erd-chat.png")


def fig_erd_identity():
    import ch04_schema as sch
    from ott_kit_c467 import titled_n
    tc, _ = sch.parse()
    c = titled_n(1000, 800, "4.5", "ER diagram of the identity schema",
                 "Supabase PostgreSQL; profiles is the hub, and auth.users belongs to Supabase Auth")
    R = lambda t, spec: _rows(tc, "identity", t, spec)  # noqa: E731
    c.card(150, 175, 220, 80, "auth.users", ["Supabase Auth, not ours"], "external", ts=17)
    p = c.entity(350, 110, 290, "profiles", R("profiles", [("PK", "id", None), ("", "email", None), ("", "display_name", None), ("", "avatar_url", None), ("", "deleted_at", None)]))
    c.entity(710, 110, 265, "outbox", R("outbox", [("PK", "event_id", None), ("", "type", None), ("", "payload", None), ("", "published_at", None)]))
    c.entity(30, 360, 290, "friend_requests", R("friend_requests", [("PK", "id", None), ("", "from_user_id", None), ("", "to_user_id", None), ("", "status", None), ("", "deleted_at", None)]))
    c.entity(370, 360, 250, "blocks", R("blocks", [("PK", "blocker_id", None), ("PK", "blocked_id", None), ("", "deleted_at", None)]))
    c.entity(700, 360, 275, "admins", R("admins", [("PK", "user_id", None), ("", "email", None), ("", "deleted_at", None)]))
    c.entity(30, 560, 290, "admin_audit", R("admin_audit", [("PK", "id", None), ("", "actor_id", None), ("", "action", None), ("", "target_id", None)]))
    c.entity(370, 560, 250, "account_deletions", R("account_deletions", [("PK", "user_id", None), ("", "status", None), ("", "steps_done", None), ("", "steps_failed", None)]))
    pb = p[1] + p[3]
    # profiles - auth.users, one to one
    c.poly([(350, 160), (260, 160)], "9,6"); c.bar(350, 160, 1, 0); c.bar(260, 160, -1, 0, off=10)
    c.plate(305, 143, "id", 13.5)
    # friend_requests -> profiles
    c.poly([(175, 360), (175, 305), (410, 305), (410, pb)], "9,6"); c.crow(175, 360, 0, 1); c.bar(410, pb, 0, -1)
    c.plate(290, 298, "from_user_id, to_user_id", 13.5)
    c.poly([(495, 360), (495, pb)], "9,6"); c.crow(495, 360, 0, 1); c.bar(495, pb, 0, -1)
    c.plate(495, 330, "blocker_id, blocked_id", 13.5)
    c.poly([(837, 360), (837, 305), (580, 305), (580, pb)], "9,6"); c.crow(837, 360, 0, 1); c.bar(580, pb, 0, -1)
    c.plate(710, 298, "user_id", 13.5)
    # trigger arrow profiles -> outbox
    c.edge("event", [(640, 160), (708, 160)])
    c.plate(674, 143, "trigger", 13.5, style="italic")
    c.text(700, 600, "admin_audit.actor_id, target_id and", 14, "normal", "start", "#37474f", "italic")
    c.text(700, 620, "account_deletions.user_id also name", 14, "normal", "start", "#37474f", "italic")
    c.text(700, 640, "profiles.id (lines omitted)", 14, "normal", "start", "#37474f", "italic")
    c.legend_er(760, "the schema declares no foreign key, so profiles stays in step with auth.users through the deletion sweep (D-101).",
                extra_boxes=[("external", "managed by Supabase", "EXTERNAL")])
    c.out_png("fig-ch04-erd-identity.png")


def fig_class_domain():
    from ott_kit_c467 import titled_n
    c = titled_n(1000, 1400, "4.7", "Logical class diagram of the chat domain",
                 "services/chat/internal/domain: records and value types with module functions, no classes in the code")
    E, V = "#e3f2fd", "#f1f8e9"
    cK = c.uml_class(105, 110, 190, "value", "ConversationKind", ["value: 'direct' | 'group'"], fill=V)
    gN = c.uml_class(105, 235, 190, "value", "GroupName", ["value: string (1 to 60)"], fill=V)
    conv = c.uml_class(400, 110, 300, "entity", "Conversation",
                       ["id: string", "kind: ConversationKind", "directKey: string | null", "groupName: GroupName | null", "avatarUrl: string | null",
                        "ownerId: string | null", "pinnedMessageId?: string | null", "createdAt: Date", "deletedAt: Date | null"], ["isDeleted(): boolean"], fill=E)
    mem = c.uml_class(815, 110, 270, "entity", "Membership",
                      ["conversationId: string", "userId: string", "role: MemberRole", "joinedAtSeq: number", "lastReadSeq: number", "lastDeliveredSeq: number", "deletedAt: Date | null"],
                      ["isDeleted(): boolean"], fill=E)
    role = c.uml_class(815, 400, 270, "value", "MemberRole", ["value: 'owner' | 'member'"], fill=V)
    msg = c.uml_class(400, 440, 330, "entity", "Message",
                      ["id: string", "conversationId: string", "senderId: string", "kind: MessageKind", "body: string", "clientMsgId: string", "seq: number",
                       "attachment: Attachment | null", "system: SystemEvent | null", "replyTo?: ReplyRef | null", "forwardedFromId?: string | null", "editedAt?: Date | null", "mentions?: Mention[]", "retractedAt: Date | null", "+ createdAt, deletedAt, retracted*"],
                      ["isDeleted(): boolean", "isRetracted(): boolean"], fill=E)
    att = c.uml_class(105, 470, 190, "value", "Attachment", ["key: string", "contentType: string", "sizeBytes: number", "filename?: string", "durationMs?: number", "posterKey?: string"], fill=V)
    kind = c.uml_class(815, 500, 270, "value", "MessageKind", ["value: 'text' | 'image' | 'video'", "        | 'document' | 'system'"], fill=V)
    sysev = c.uml_class(815, 610, 270, "union", "SystemEvent", ["group_created", "members_added", "member_removed", "member_left", "renamed", "avatar_changed", "owner_transferred", "message_pinned", "message_unpinned", "call_ended"], fill=V)
    rr = c.uml_class(105, 700, 190, "value", "ReplyRef", ["messageId: string", "original: ReplyOriginal | null"], fill=V)
    mn = c.uml_class(105, 845, 190, "value", "Mention", ["userId: string", "start: number", "length: number"], fill=V)
    rc = c.uml_class(105, 1005, 190, "value", "ReactionCode", ["heart, like, haha,", "wow, sad, angry"], fill=V)
    # Conversation 1 - * Membership
    c.poly([(550, 190), (680, 190)]); c.text(562, 180, "1", 14, "bold", "start"); c.text(668, 180, "*", 16, "bold", "end")
    c.plate(615, 212, "by conversationId", 13)
    # Conversation 1 - * Message
    cb = conv[1] + conv[3]
    c.poly([(400, cb), (400, 440)]); c.text(410, cb + 18, "1", 14, "bold", "start"); c.text(410, 432, "*", 16, "bold", "start")
    c.plate(500, cb + 24, "by conversationId", 13)
    # Message <>-- 0..1 Attachment (composition)
    c.poly([(235, 500), (200, 500)]); c.diamond(235, 500, 1, 0, filled=True, s=8)
    c.text(214, 488, "0..1", 13, "bold", "middle")
    # dependencies on value types: dashed, open head at the value type
    c.poly([(250, 140), (200, 140)], "8,5"); c.vhead(200, 140, -1, 0)
    c.poly([(250, 190), (230, 235), (200, 262)], "8,5"); c.vhead(200, 262, -1, 0)
    c.poly([(815, 360), (815, 400)], "8,5"); c.vhead(815, 400, 0, 1)
    c.poly([(565, 560), (680, 540)], "8,5"); c.vhead(680, 540, 1, 0)
    c.poly([(565, 640), (680, 660)], "8,5"); c.vhead(680, 660, 1, 0)
    c.text(400, 990, "a reaction row is (messageId, userId, ReactionCode):", 13.5, "normal", "start", "#37474f", "italic")
    c.text(400, 1010, "chat has no Reaction class in domain/", 13.5, "normal", "start", "#37474f", "italic")
    c.text(400, 950, "userId, senderId, ownerId name an identity profile;", 13.5, "normal", "start", "#37474f", "italic")
    c.text(400, 970, "chat has no Profile class (D-104)", 13.5, "normal", "start", "#37474f", "italic")
    # legend
    ly = 1160
    c.text(44, ly, "What a box is", 18, "bold", "start", "#455a64")
    x, y = 44, ly + 14
    c.raw(f'<rect x="{x}" y="{y}" width="210" height="46" fill="#ffffff" stroke="#263238" stroke-width="2.4"/>')
    c.raw(f'<rect x="{x}" y="{y}" width="210" height="24" fill="{E}" stroke="#263238" stroke-width="2.4"/>')
    c.text(x + 105, y + 17, "\u00abentity\u00bb  Name", 14.5, "bold")
    c.text(x + 8, y + 40, "attribute: type", 13.5, "normal", "start")
    c.raw(f'<rect x="{x + 240}" y="{y}" width="210" height="46" fill="#ffffff" stroke="#263238" stroke-width="2.4"/>')
    c.raw(f'<rect x="{x + 240}" y="{y}" width="210" height="24" fill="{V}" stroke="#263238" stroke-width="2.4"/>')
    c.text(x + 345, y + 17, "\u00abvalue\u00bb  Name", 14.5, "bold")
    c.text(x + 248, y + 40, "value or union type", 13.5, "normal", "start")
    c.text(x + 470, y + 22, "entity: has an id; value: compared by content", 14.5, "normal", "start", "#37474f")
    y += 82
    c.text(44, y, "What a line means", 18, "bold", "start", "#455a64")
    ay = y + 36
    c.poly([(48, ay), (140, ay)]); c.text(152, ay + 5, "association with multiplicity", 15, "normal", "start", "#37474f", "italic")
    c.poly([(380, ay), (470, ay)]); c.diamond(380, ay, -1, 0, True, 8); c.text(484, ay + 5, "composition (owns)", 15, "normal", "start", "#37474f", "italic")
    c.poly([(680, ay), (770, ay)], "8,5"); c.vhead(770, ay, 1, 0); c.text(784, ay + 5, "uses as attribute type", 15, "normal", "start", "#37474f", "italic")
    y = ay + 50
    y = c.take(y, "entities refer to each other by id, and the small value types carry the rules (name length, allowed kinds).")
    c.H = int(y + 30)
    c.out_png("fig-ch04-class-domain.png")


def fig_c4_chat():
    from ott_kit_c467 import titled_n
    cc = comp_counts()["chat"]
    import csv as _csv
    ifs = [r for r in _csv.DictReader(open(DATA / "ch07-interfaces.csv")) if r["file"].endswith("chat/internal/application/ports.ts")]
    c = titled_n(1000, 1000, "4.8", "C4 level 3: components of the chat container",
                 "one Lambda bundle per trigger; every arrow inside the boundary points toward the ports and the domain")
    # outside, top
    c.card(150, 128, 210, 66, "Clients", ["web, admin, Android"], "client", ts=17, ls=14)
    c.card(420, 128, 190, 66, "API Gateway", ["HTTP and WebSocket"], "managed", ts=17, ls=14)
    c.card(690, 128, 200, 66, "SQS queue", ["identity events"], "queue", ts=17, ls=14)
    c.card(900, 128, 150, 66, "EventBridge", ["hourly + wake"], "managed", ts=17, ls=14)
    c.group(15, 215, 985, 650)
    c.plate(30, 240, "Container: chat  [TypeScript, 4 Lambda functions]", 15.5, "start", "normal", "bold")
    # inbound adapters
    c.card(125, 305, 200, 74, "HTTP handlers", ["[adapter] routes,", "DTOs, rate limits"], "adapter", ts=17, ls=13)
    c.card(345, 305, 200, 74, "WebSocket handler", ["[adapter] typing,", "calls, heartbeat"], "adapter", ts=17, ls=13)
    c.card(565, 305, 190, 74, "SQS consumer", ["[adapter] copies,", "account erasure"], "adapter", ts=17, ls=13)
    c.card(795, 305, 200, 74, "Outbox relay", ["[entrypoint] reads", "chat.outbox"], "entry", ts=17, ls=13)
    # core
    c.card(230, 450, 320, 80, "Use cases", [f"[application] {cc_files('application')} files, one", "use case per file"], "usecase", ts=18, ls=14)
    c.card(570, 450, 230, 80, "Ports", [f"[application] {len(ifs)} interfaces", "in ports.ts"], "port", ts=18, ls=14)
    c.card(840, 450, 200, 80, "Domain", [f"[domain] {cc['domain']} files,", "pure rules"], "domain", ts=18, ls=14)
    # outbound adapters
    xs = [100, 255, 410, 565, 720, 880]
    outs = [("Store", "[adapter]", "Postgres"), ("Events", "[adapter]", "SNS publisher"), ("Media signer", "[adapter]", "S3 + CloudFront"),
            ("Connections", "[adapter]", "DynamoDB"), ("AI client", "[adapter]", "HTTP, service token"), ("Content policy", "[contract]", "moderation/policy.ts")]
    for x, (n, t, d) in zip(xs, outs):
        k = "contract" if n == "Content policy" else "adapter"
        c.card(x, 598, 140, 74, n, [t, d], k, ts=16, ls=12.5)
    # externals bottom
    ex = [("Neon", "chat schema", "store", 100), ("SNS topic", "ott-events-dev", "queue", 255), ("S3, CloudFront", "uploads/", "managed", 410),
          ("DynamoDB", "connections", "store", 565), ("ai service", "POST /ai/generate", "service", 720)]
    for n, d, k, x in ex:
        c.card(x, 790, 140, 92, n, [d], k, ts=16, ls=13)
        c.edge("path", [(x, 636), (x, 744)])
    # arrows: callers
    c.edge("path", [(255, 128), (325, 128)]); c.label("path", 290, 114, "HTTPS", plate=False, prefix=False)
    c.edge("path", [(420, 162), (420, 185), (125, 185), (125, 268)])
    c.edge("path", [(420, 162), (420, 185), (345, 185), (345, 268)])
    c.edge("event", [(690, 162), (690, 190), (565, 190), (565, 268)])
    c.edge("event", [(900, 162), (900, 190), (795, 190), (795, 268)])
    # inbound -> use cases
    c.edge("path", [(125, 343), (125, 410), (150, 410)]); c.edge("path", [(345, 343), (345, 410), (300, 410)])
    c.edge("path", [(565, 343), (565, 378), (360, 378), (360, 410)])
    # use cases -> ports, domain
    c.edge("supply", [(392, 450), (453, 450)])
    c.edge("supply", [(230, 490), (230, 520), (840, 520), (840, 492)])
    # outbound adapters implement ports (bus under the core)
    c.line([(100, 561), (100, 545), (880, 545)], "supply")
    for x in xs[1:-1]:
        c.line([(x, 561), (x, 545)], "supply")
    c.line([(880, 561), (880, 545)], "supply")
    c.edge("supply", [(570, 545), (570, 492)])
    c.note(760, 538, "implements", size=14)
    c.finish(880,
             [("adapter", "adapter", "ADAPTER"), ("usecase", "use cases", "USE CASE"), ("port", "port (interface)", "PORT"), ("domain", "domain", "DOMAIN"),
              ("contract", "other service's contract", "CONTRACT"), ("entry", "entrypoint", "ENTRYPOINT"), ("service", "other service", "SERVICE"),
              ("managed", "AWS service", "MANAGED"), ("store", "database", "STORE"), ("queue", "queue or topic", "QUEUE"), ("client", "client", "CLIENT")],
             [("path", "calls, in call direction"), ("supply", "depends on / implements"), ("event", "asynchronous trigger")],
             "the six outbound adapters are replaceable behind the ports; use cases never see AWS, Postgres or HTTP types.")
    c.out_png("fig-ch04-c4-chat.png")


def cc_files(layer):
    return comp_counts()["chat"][layer]


FIGS = {"c4-chat": fig_c4_chat, "ownership": fig_ownership, "erd-chat": fig_erd_chat, "erd-identity": fig_erd_identity,
        "class-domain": fig_class_domain, "outbox": fig_outbox, "partition": fig_partition}
if __name__ == "__main__":
    for k in (sys.argv[1:] or FIGS):
        FIGS[k]()
