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
    for name, x, w in [("identity", 82, 100), ("notification", 197, 106), ("ai", 312, 80), ("moderation", 415, 96), ("realtime", 519, 90),
                       ("chat", 679, 120), ("analytics", 890, 120)]:
        c.card(x, y_s, w, 62, name, [], "service", ts=17)
    for x in (82, 197, 312, 679, 890):
        c.edge("path", [(x, y_s - 32), (x, sy + 66)])
    c.label("path", 130, 380, "writes", plate=True)
    c.edge("supply", [(415, y_s - 32), (415, sy + 66)])
    c.edge("supply", [(519, y_s - 32), (519, sy + 66)])
    c.note(527, 400, "claim a row", anchor="start")
    c.finish(575,
             [("service", "service (code we wrote)", "SERVICE"), ("store", "database schema", "STORE")],
             [("path", "writes its own schema"), ("supply", "reads or claims, never owns")],
             "five services own a schema; moderation and realtime own none and only claim events in the shared ledger.")
    c.out_png("fig-ch04-ownership.png")


def comp_counts():
    rows = list(csv.DictReader(open(DATA / "ch07-components.csv")))
    out: dict[str, dict[str, int]] = {}
    for r in rows:
        if "/" not in r["component"]:
            continue
        svc, layer = r["component"].split("/", 1)
        if svc not in ("ai", "analytics", "chat", "identity", "moderation", "notification", "realtime"):
            continue
        key = "adapters" if layer.startswith("adapters") else layer
        out.setdefault(svc, {}).setdefault(key, 0)
        out[svc][key] += int(r["files"])
    return out


def fig_partition():
    cc = comp_counts()
    svcs = ["chat", "identity", "ai", "analytics", "notification", "realtime", "moderation"]
    c = titled(1000, 700, "4.2", "Seven services, five layers each",
               "services partition the system by domain; the layers inside a service partition it technically (source files, tests excluded)")
    x0, dx = 205, 112
    rows = [("contract", "contract", "contract"), ("domain", "domain", "domain"), ("application", "application", "usecase"),
            ("adapters", "adapters", "adapter"), ("entrypoints", "entrypoints", "entry")]
    for j, s in enumerate(svcs):
        tot = sum(cc[s].values())
        c.text(x0 + j * dx, 120, s, 17, "bold")
        c.text(x0 + j * dx, 142, f"{tot} files", 14, color="#455a64")
    for i, (lab, key, kind) in enumerate(rows):
        y = 200 + i * 68
        c.text(40, y + 6, lab, 17, "bold", "start")
        for j, s in enumerate(svcs):
            n = cc[s].get(key, 0)
            if n:
                c.card(x0 + j * dx, y, 92, 50, str(n), [], kind, tag=False, ts=19)
            else:
                c.text(x0 + j * dx, y + 6, "none", 14, color="#78909c", style="italic")
    c.out.append('<path d="M 70 168 L 70 168" />')
    c.finish(560,
             [("contract", "contract: public types and events", "CONTRACT"), ("domain", "domain: pure rules", "DOMAIN"),
              ("usecase", "application: use cases and ports", "USE CASE"), ("adapter", "adapters: HTTP, SQS, stores", "ADAPTER"),
              ("entry", "entrypoints: one per Lambda", "ENTRYPOINT")],
             [],
             "chat holds 123 of the 300 service files and moderation 9; the five-layer shape repeats in all seven.")
    c.out_png("fig-ch04-partition.png")


def fig_outbox():
    c = titled(1000, 560, "4.3", "Transactional outbox: identity to chat",
               "the event is written in the same transaction as the change, then relayed once a minute (D-130)")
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


def _erd_card(c, tables_cols, cx, cy, w, schema, table, show, title_extra="", kind="store"):
    cols = tables_cols[f"{schema}.{table}"]["columns"]
    pk = tables_cols[f"{schema}.{table}"]["pk"]
    lines = []
    for col in show:
        assert col in cols, f"{schema}.{table} has no column {col}"
        lines.append(("PK " if col in pk else "   ") + col)
    h = 52 + 20 * len(lines)
    c.card(cx, cy, w, h, f"{table}{title_extra}", lines, kind, ts=17, ls=14)
    return h


def fig_erd_chat():
    import ch04_schema as sch
    tc, _ = sch.parse()
    c = titled(1000, 760, "4.4", "chat schema: tables and logical references",
               "no foreign key exists (D-104); every dotted arrow is a column the code keeps consistent")
    w = 270
    h = {}
    h["conversations"] = _erd_card(c, tc, 150, 185, w, "chat", "conversations", ["id", "kind", "direct_key", "owner_id", "deleted_at"])
    h["members"] = _erd_card(c, tc, 500, 185, w, "chat", "conversation_members", ["conversation_id", "user_id", "joined_at_seq", "last_read_seq"])
    h["users"] = _erd_card(c, tc, 850, 185, w - 40, "chat", "users", ["id", "display_name", "is_admin", "profile_at"], " (copy)")
    h["messages"] = _erd_card(c, tc, 150, 470, w, "chat", "messages", ["id", "conversation_id", "sender_id", "seq", "client_msg_id", "reply_to_id", "retracted_at"])
    h["reactions"] = _erd_card(c, tc, 500, 470, w, "chat", "reactions", ["message_id", "user_id", "reaction"])
    h["outbox"] = _erd_card(c, tc, 850, 470, w - 40, "chat", "outbox", ["event_id", "type", "payload", "published_at"])
    # logical references: from the referencing table to the referenced one
    c.edge("supply", [(365, 190), (285, 190)])
    c.label("supply", 325, 172, "conversation_id", plate=True, prefix=False)
    c.edge("supply", [(150, 405), (150, 238)])
    c.label("supply", 150, 322, "conversation_id", plate=True, prefix=False)
    c.edge("supply", [(365, 470), (285, 470)])
    c.label("supply", 325, 452, "message_id", plate=True, prefix=False)
    c.edge("supply", [(635, 160), (715, 160)])
    c.label("supply", 675, 142, "user_id", plate=True, prefix=False)
    c.note(850, 305, "messages.sender_id and reactions.user_id", size=14)
    c.note(850, 325, "also name users.id", size=14)
    c.finish(640,
             [("store", "table (PK = primary key columns)", "STORE")],
             [("supply", "logical reference, not a foreign key")],
             "the database enforces only primary keys and uniques; deleted_at and the code keep the references valid.")
    c.out_png("fig-ch04-erd-chat.png")


def fig_erd_identity():
    import ch04_schema as sch
    tc, _ = sch.parse()
    c = titled(1000, 800, "4.5", "identity schema: tables and logical references",
               "profiles is the hub; auth.users belongs to Supabase Auth and is joined by id, not by key")
    w = 250
    c.card(130, 140, 190, 70, "auth.users", ["Supabase Auth"], "external", ts=17)
    _erd_card(c, tc, 500, 175, w, "identity", "profiles", ["id", "email", "display_name", "avatar_url", "deleted_at"])
    _erd_card(c, tc, 850, 175, w - 40, "identity", "outbox", ["event_id", "type", "payload", "published_at"])
    _erd_card(c, tc, 150, 440, w, "identity", "friend_requests", ["id", "from_user_id", "to_user_id", "status", "deleted_at"])
    _erd_card(c, tc, 450, 450, w - 20, "identity", "blocks", ["blocker_id", "blocked_id", "deleted_at"])
    _erd_card(c, tc, 740, 450, w - 40, "identity", "admins", ["user_id", "email", "deleted_at"])
    _erd_card(c, tc, 150, 655, w, "identity", "admin_audit", ["id", "actor_id", "target_id", "action"])
    _erd_card(c, tc, 450, 655, w - 20, "identity", "account_deletions", ["user_id", "status", "steps_done"])
    c.edge("supply", [(225, 140), (375, 140)])
    c.label("supply", 300, 122, "id", plate=True, prefix=False)
    c.edge("supply", [(150, 372), (400, 268)])
    c.edge("supply", [(450, 392), (480, 268)])
    c.edge("supply", [(700, 410), (580, 268)])
    c.edge("event", [(625, 175), (725, 175)])
    c.label("event", 675, 157, "trigger", plate=True, prefix=False)
    c.note(280, 340, "from_user_id, to_user_id", size=14)
    c.note(450, 345, "blocker_id, blocked_id", size=14)
    c.note(770, 640, "admin_audit.actor_id, target_id and", size=14)
    c.note(770, 660, "account_deletions.user_id also name", size=14)
    c.note(770, 680, "profiles.id", size=14)
    c.finish(770,
             [("store", "table", "STORE"), ("external", "managed by Supabase", "EXTERNAL")],
             [("supply", "logical reference, no foreign key"), ("event", "trigger writes a row")],
             "identity.contacts, kept for history, is neither read nor written since D-120 and is left out.")
    c.out_png("fig-ch04-erd-identity.png")


def fig_events():
    c = titled(1000, 620, "4.6", "Events on the bus and who consumes them",
               "seven event types, two producers, five consumers; each consumer has its own queue and DLQ (D-56, D-57)")
    c.card(120, 190, 210, 80, "chat", ["MessageSent, Reaction*,", "ConversationChanged"], "service", ts=17, ls=13)
    c.card(120, 370, 210, 80, "identity", ["ProfileChanged, AdminChanged,", "BlockChanged"], "service", ts=17, ls=13)
    c.card(430, 280, 150, 86, "SNS topic", ["ott-events-dev"], "queue", ts=17)
    cons = [("realtime", "MessageSent, ReactionAdded,", "ReactionRemoved", 125), ("notification", "MessageSent, ReactionAdded", "", 225),
            ("moderation", "MessageSent (not system)", "", 325), ("analytics", "MessageSent, Reaction*,", "ConversationChanged, Profile/AdminChanged", 425),
            ("chat", "ProfileChanged, AdminChanged,", "BlockChanged", 525)]
    for name, l1, l2, y in cons:
        c.card(790, y + 20, 340, 76, f"{name} queue", [l1] + ([l2] if l2 else []), "queue", ts=17, ls=13)
        c.edge("event", [(505, 280), (570, 280), (570, y + 20), (620, y + 20)])
    c.edge("event", [(225, 190), (290, 190), (290, 265), (355, 265)])
    c.edge("event", [(225, 370), (290, 370), (290, 295), (355, 295)])
    c.finish(640,
             [("service", "producer", "SERVICE"), ("queue", "topic or queue", "QUEUE")],
             [("event", "asynchronous event")],
             "events carry state, not commands: a consumer needs no call back into the producer.")
    c.out_png("fig-ch04-events.png")


FIGS = {"ownership": fig_ownership, "partition": fig_partition, "outbox": fig_outbox, "erd-chat": fig_erd_chat,
        "erd-identity": fig_erd_identity, "events": fig_events}
if __name__ == "__main__":
    for k in (sys.argv[1:] or FIGS):
        FIGS[k]()
