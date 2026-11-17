"""Chapter 8 figures (distributed concerns), drawn with the servant-thesis kit (ott_kit.py, servant_kit/kit.py).

Re-draw with:  python3 report/scripts/ch08_figs.py [name ...]      (needs Google Chrome for the PNG)
Outputs: report/figures/fig-ch08-*.png (2x, about 3800 px), report/figures/svg/*.svg, grayscale copies in /tmp/ott-fig-gray.
Every fact drawn here is tied to a file on main in report/qa/08-factcheck.md.
"""
from __future__ import annotations

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from ott_kit import OttCanvas  # noqa: E402

DOT = "·"


def fig_fallacy_map():
    c = OttCanvas(1900, 1125)
    c.title(f"8.1 {DOT} The eight fallacies, placed on the architecture",
            "each number marks a place where the system answers one fallacy; Table 8.1 says how")
    c.box(190, 230, "Clients", ["web, admin, Android, macOS/iOS"], "client", w=290, h=100)
    c.box(560, 230, "CloudFront", ["one public door, TLS"], "reuse", w=270, h=100)
    c.box(900, 230, "API Gateway", ["HTTP API and WebSocket API"], "reuse", w=270, h=100)
    c.box(1250, 230, "Lambda functions", ["chat, identity, analytics, ai", "ack after the INSERT"], "service", w=330, h=110)
    c.box(1700, 230, "Postgres", ["Supabase and two Neon projects"], "store", w=320, h=110)
    c.edge("path", [(335, 230), (425, 230)])
    c.edge("path", [(695, 230), (765, 230)])
    c.edge("path", [(1035, 230), (1085, 230)])
    c.edge("path", [(1415, 230), (1540, 230)])
    c.box(430, 480, "S3 media", ["presigned POST, never through Lambda"], "store", w=330, h=100)
    c.edge("path", [(520, 280), (520, 425)])
    c.box(850, 480, "DynamoDB connections", ["socket routing, TTL 24 h"], "store", w=300, h=100)
    c.edge("path", [(1150, 285), (950, 425)])
    c.box(1330, 480, "SNS topic and 5 SQS queues", ["3 deliveries, then a DLQ with an alarm"], "queue", w=420, h=100)
    c.edge("learn", [(1290, 285), (1290, 425)], "publish after commit", 1470, 355)
    c.box(1330, 770, "Consumers", ["notification, analytics, moderation,", "realtime, chat (a copy)"], "service", w=420, h=110)
    c.edge("supply", [(1330, 530), (1330, 715)])
    c.box(1730, 770, "Outbox relays", ["identity, chat; rate(1 minute)"], "service", w=290, h=100)
    c.edge("path", [(1730, 285), (1730, 715)], "reads outbox", 1730, 480)
    c.edge("supply", [(1650, 720), (1520, 530)])
    c.box(190, 770, "Reconnect and catch up", ["backoff 0.5 s to 30 s,", "then GET /sync?since=seq"], "client", w=330, h=110)
    c.box(660, 770, "External providers", ["AWS, Supabase, Neon, GitHub,", "one AI vendor at a time"], "reuse", w=380, h=110)
    for n, x, y in [(1, 1075, 462), (1, 60, 715), (2, 1075, 175), (3, 260, 455), (4, 1000, 175), (5, 700, 455),
                    (6, 510, 715), (7, 700, 175), (8, 60, 175)]:
        c.num(x, y, n)
    c.legend(900, "Take-away: each fallacy has a mechanism in the code; fallacy 2 (latency) is the one the measurements do not close.",
             kinds=[("client", "Client runtime"), ("reuse", "Managed or external service"), ("service", "Our Lambda code"),
                    ("queue", "Topic or queue"), ("store", "Data store")],
             arrows=[("path", "synchronous call"), ("supply", "asynchronous delivery"), ("learn", "best effort, failure swallowed")])
    c.done("fig-ch08-fallacy-map.png")


def fig_send_tx():
    c = OttCanvas(1900, 1190)
    c.title(f"8.2 {DOT} The send path: what is atomic, what is best effort",
            "one local transaction decides the message; everything after the commit can fail without losing it")
    c.box(190, 250, "Client", ["web or app"], "client", w=220, h=90)
    c.box(600, 250, "chat Lambda", ["membership check on chat's own table", "banned-term check (tier 1)"], "service", w=380, h=110)
    c.group(830, 120, 1860, 400, "one local ACID transaction in chat's own database")
    c.box(1010, 270, "chat.messages", ["INSERT; seq = identity column"], "store", w=290, h=100)
    c.box(1360, 270, "unique (conversation_id,", ["client_msg_id): a retry adds nothing"], "rule", w=330, h=100)
    c.box(1700, 270, "trigger: summary", ["conversation row and last seq"], "rule", w=240, h=100)
    c.edge("path", [(790, 250), (865, 250)], "INSERT", 828, 232)
    c.edge("path", [(600, 195), (600, 120), (190, 120), (190, 205)], "201 ack: durably stored (D-07)", 395, 112)
    c.edge("path", [(300, 250), (410, 250)], "POST", 355, 232)
    c.box(600, 560, "SNS topic and 5 SQS queues", ["one queue and one DLQ per consumer"], "queue", w=470, h=100)
    c.edge("learn", [(600, 305), (600, 510)], "publish MessageSent: awaited, errors swallowed", 905, 445)
    c.group(1140, 470, 1860, 690, "never eventually consistent")
    c.text(1160, 530, "membership check on every send (D-49)", 16, anchor="start")
    c.text(1160, 560, "message order: server seq, never the bus (D-48)", 16, anchor="start")
    c.text(1160, 600, "accepted exception (D-129): admin flag and blocks", 16, anchor="start")
    c.text(1160, 628, "are a copy in chat, up to about a minute late", 16, anchor="start")
    xs = [190, 520, 850, 1180, 1510]
    names = [("notification", "unread badge"), ("analytics", "daily figures"), ("moderation", "scan, then retract"),
             ("realtime", "push to open sockets"), ("chat (copy)", "users and blocks")]
    for x, (n, l) in zip(xs, names):
        c.box(x, 840, n, [l], "service", w=290, h=90)
        c.edge("supply", [(x, 795), (x, 745)] if False else [(x, 795), (x, 740), (600 if x != 600 else x, 740)] if False else [(x, 795), (x, 740)])
    c.line([(190, 740), (1510, 740)], "supply")
    c.edge("supply", [(600, 610), (600, 740)])
    c.label("supply", 1050, 730, "eventually consistent (BASE): nobody waits for a statistic")
    c.note(950, 925, "Gap: commit and publish are two writes. A lost event is repaired by the history read and by /sync, not by the bus.")
    c.legend(965, "Take-away: the user's wait ends at the commit; a failed publish costs a late side effect, never the message.",
             kinds=[("client", "Client"), ("service", "Our Lambda code"), ("rule", "Database rule or trigger"),
                    ("store", "Data store"), ("queue", "Topic or queue")],
             arrows=[("path", "synchronous call or reply"), ("supply", "asynchronous delivery"), ("learn", "best effort, failure swallowed")])
    c.done("fig-ch08-send-tx.png")


def fig_outbox():
    c = OttCanvas(1900, 1125)
    c.title(f"8.3 {DOT} The transactional outbox (D-130)",
            "an event about state is written in the same transaction as the change, then relayed at least once")
    c.box(240, 250, "identity database", ["profiles, blocks, admins", "+ identity.outbox, filled by a trigger"], "store", w=400, h=130)
    c.box(240, 520, "chat database", ["conversations", "+ chat.outbox, filled by a trigger"], "store", w=400, h=130)
    c.box(840, 385, "Outbox relay Lambda", ["one per service, rate(1 minute)", "SELECT ... FOR UPDATE SKIP LOCKED", "batch of 100; published rows kept 7 days"],
          "service", w=420, h=170)
    c.edge("path", [(440, 250), (630, 340)], "reads unpublished rows", 560, 270)
    c.edge("path", [(440, 520), (630, 430)])
    c.box(1330, 385, "SNS topic", ["at least once", "full snapshots, not deltas"], "queue", w=300, h=130)
    c.edge("supply", [(1050, 385), (1180, 385)], "publish", 1115, 365)
    c.box(1730, 250, "chat consumer", ["chat.users, chat.blocks"], "service", w=300, h=100)
    c.box(1730, 520, "analytics consumer", ["analytics.users,", "analytics.conversations"], "service", w=300, h=110)
    c.edge("supply", [(1480, 345), (1580, 270)])
    c.edge("supply", [(1480, 430), (1580, 500)])
    c.note(950, 700, "Events: ProfileChanged, AdminChanged, BlockChanged (identity); ConversationChanged (chat). Newest occurredAt wins, so a duplicate changes nothing.")
    c.note(950, 735, "Cost accepted in D-129: a copy is up to about one minute behind its source, the length of one relay run.")
    c.group(40, 770, 1860, 850, "still inline, after commit, best effort")
    c.text(950, 826, "MessageSent and the reaction events are published by the use case, not by the outbox; consumers dedupe them on (event_id, handler).", 16)
    c.legend(895, "Take-away: a change and its event commit together or not at all; delivery to the copies is late but cannot be lost.",
             kinds=[("store", "Database with an outbox table"), ("service", "Our Lambda code"), ("queue", "Topic")],
             arrows=[("path", "synchronous read or write"), ("supply", "asynchronous delivery")])
    c.done("fig-ch08-outbox.png")


def fig_dlq():
    c = OttCanvas(1900, 1045)
    c.title(f"8.4 {DOT} A failing message: retry, dead-letter queue, alarm",
            "one queue and one DLQ per consumer; a person is the last step")
    c.box(190, 250, "SNS topic", ["raw message delivery"], "queue", w=250, h=100)
    c.box(580, 250, "SQS queue", ["visibility timeout", "max(30 s, 6 x function timeout)"], "queue", w=330, h=110)
    c.box(1010, 250, "Consumer Lambda", ["INSERT (event_id, handler)", "ON CONFLICT DO NOTHING"], "service", w=330, h=110)
    c.box(1440, 250, "Success", ["message deleted; a failure is", "returned as batchItemFailures"], "rule", w=330, h=110)
    c.edge("path", [(315, 250), (415, 250)])
    c.edge("path", [(745, 250), (845, 250)])
    c.edge("path", [(1175, 250), (1275, 250)])
    c.edge("learn", [(1010, 305), (1010, 420), (580, 420), (580, 305)], "failed item returns: deliveries 1 and 2", 795, 412)
    c.box(580, 600, "DLQ", ["after the 3rd delivery;", "kept 14 days; redrive only", "from its own queue"], "queue", w=330, h=130)
    c.edge("learn", [(500, 305), (500, 535)], "3rd failure", 460, 470)
    c.box(1010, 600, "CloudWatch alarm", ["DLQ depth > 0, period 5 min", "no notification target yet"], "rule", w=330, h=110)
    c.box(1440, 600, "Person", ["looks at the message,", "fixes the cause, redrives"], "human", w=330, h=110)
    c.edge("path", [(745, 600), (845, 600)])
    c.edge("path", [(1175, 600), (1275, 600)])
    c.note(950, 740, "Case, ticket #32: moderation lacked an environment variable, so every invocation failed before it ran.")
    c.note(950, 772, "31 invocations, 0 successes, 7 messages parked; the alarm existed and nobody was told.")
    c.legend(815, "Take-away: three deliveries and a DLQ keep a poison message from looping, but only an alarm with a reader makes it visible.",
             kinds=[("queue", "Topic or queue"), ("service", "Our Lambda code"), ("rule", "Rule or alarm"), ("human", "Person")],
             arrows=[("path", "normal delivery"), ("learn", "retry or escalation")])
    c.done("fig-ch08-dlq.png")


def fig_contracts():
    c = OttCanvas(1900, 1155)
    c.title(f"8.5 {DOT} Where a contract sits, and what checks it",
            "TypeScript shares types across seams; the other seams are checked by tests or by nothing")
    c.box(190, 280, "Web and admin", ["TypeScript clients"], "client", w=260, h=90)
    c.box(640, 280, "contract/api", ["chat 12 files, identity 5,", "ai 2, analytics 1"], "rule", w=310, h=110)
    c.box(1090, 280, "Handlers", ["same types, same repo"], "service", w=260, h=90)
    c.edge("path", [(320, 280), (485, 280)], "import", 400, 262)
    c.edge("path", [(795, 280), (960, 280)], "import", 880, 262)
    c.box(1600, 280, "Swift client", ["own Codable models"], "client", w=290, h=90)
    c.edge("learn", [(1600, 235), (1600, 150), (640, 150), (640, 225)], "DecodeTests: fixtures follow contract/api", 1120, 142)
    c.box(190, 560, "Chat, identity", ["publish events"], "service", w=260, h=90)
    c.box(640, 560, "contract/events", ["chat 7 files, identity 4;", "add a field, never remove one"], "rule", w=310, h=110)
    c.box(1090, 560, "Consumers", ["notification, analytics,", "moderation, realtime, chat"], "service", w=340, h=110)
    c.edge("path", [(320, 560), (485, 560)], "import", 400, 542)
    c.edge("path", [(795, 560), (920, 560)], "import", 860, 542)
    c.box(1600, 560, "path prefix /v1/", ["every route; apps cannot be", "forced to update (D-14)"], "rule", w=340, h=110)
    c.box(400, 810, "moderation consumer", ["retracts through chat's use case"], "service", w=350, h=100)
    c.box(1100, 810, "chat handler", ["checks X-Ott-Service-Token"], "service", w=330, h=100)
    c.edge("path", [(575, 810), (935, 810)], "HTTP through CloudFront (D-115)", 755, 792)
    c.group(1380, 740, 1860, 900, "not built")
    c.text(1400, 815, "oasdiff on every pull request", 16, anchor="start")
    c.text(1400, 842, "(NFR-17; D-28 deferred)", 16, anchor="start")
    c.legend(935, "Take-away: inside the monorepo the compiler guards the contracts; across languages and across time only tests do.",
             kinds=[("client", "Client"), ("rule", "Contract or rule"), ("service", "Our Lambda code")],
             arrows=[("path", "import or call"), ("learn", "checked by tests only")])
    c.done("fig-ch08-contracts.png")


FUNCS = {"fallacy-map": fig_fallacy_map, "send-tx": fig_send_tx, "outbox": fig_outbox, "dlq": fig_dlq, "contracts": fig_contracts}

if __name__ == "__main__":
    for name in (sys.argv[1:] or FUNCS):
        FUNCS[name]()
