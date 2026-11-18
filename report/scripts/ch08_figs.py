"""Chapter 8 figures (distributed concerns), drawn with the servant-thesis kit (ott_kit.py, servant_kit/kit.py).

Canvas 1250 px wide, printed at the text width (see ott_kit.F). Re-draw with:  python3 report/scripts/ch08_figs.py [name ...]
(needs Google Chrome for the PNG). Every fact drawn here is tied to a file on main in report/qa/08-factcheck.md.
"""
from __future__ import annotations

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from ott_kit import OttCanvas, Seq  # noqa: E402

DOT = "·"
W = 1250


def fig_fallacy_map():
    c = OttCanvas(W, 900)
    c.title(f"8.1 {DOT} The eight fallacies on the architecture",
            "a number marks the box where the system answers that fallacy; the table in Section 8.1 says how")
    xs = [165, 465, 765, 1065]
    A, B, C = 200, 410, 620
    c.box(xs[0], A, "Clients", ["web, admin, Android,", "macOS and iOS"], "client", w=250, h=104)
    c.box(xs[1], A, "CloudFront", ["one public door, TLS"], "reuse", w=250, h=104)
    c.box(xs[2], A, "API Gateway", ["HTTP and WebSocket", "APIs"], "reuse", w=250, h=104)
    c.box(xs[3], A, "Lambda", ["chat, identity,", "analytics, ai"], "service", w=250, h=104)
    for a, b in zip(xs, xs[1:]):
        c.edge("path", [(a + 125, A), (b - 125, A)])
    c.box(xs[1], B, "S3 media", ["presigned POST,", "not via Lambda"], "store", w=250, h=124)
    c.edge("path", [(xs[1], A + 52), (xs[1], B - 62)])
    c.box(xs[2], B, "DynamoDB", ["sockets, TTL 24 h"], "store", w=250, h=124)
    c.edge("path", [(xs[3] - 60, A + 52), (xs[2] + 60, B - 62)])
    c.box(xs[3], B, "Postgres", ["Supabase, 2 Neon;", "outbox relay"], "store", w=250, h=124)
    c.edge("path", [(xs[3] + 60, A + 52), (xs[3] + 60, B - 62)])
    c.box(xs[3], C, "SNS and 5 SQS queues", ["3 deliveries,", "then a DLQ and alarm"], "queue", w=250, h=104)
    c.edge("learn", [(xs[3] - 60, A + 52), (xs[3] - 60, B - 52)] if False else [(1225, A), (1225, C), (xs[3] + 125, C)], "publish", 1130, 520)
    c.box(xs[2], C, "Consumers", ["notification, analytics,", "moderation, realtime,", "chat copy"], "service", w=250, h=124)
    c.edge("supply", [(xs[3] - 125, C), (xs[2] + 125, C)])
    c.box(xs[0], B, "Reconnect", ["backoff 0.5 s to 30 s,", "then GET /sync"], "client", w=250, h=104)
    c.box(xs[0], C, "Outside parties", ["AWS, Supabase, Neon,", "GitHub, AI vendor"], "reuse", w=250, h=104)
    for n, x, y in [(8, 50, 145), (7, 355, 145), (4, 655, 145), (2, 955, 145), (3, 355, 355), (5, 655, 355),
                    (1, 1175, 355), (1, 55, 355), (6, 55, 565)]:
        c.num(x, y, n)
    c.legend(720, "Take-away: each fallacy has a mechanism in code; fallacy 2, latency, is the one the measurements do not close.",
             kinds=[("client", "Client"), ("reuse", "Managed or external"), ("service", "Our Lambda code"),
                    ("queue", "Topic, queue"), ("store", "Data store")],
             arrows=[("path", "synchronous call"), ("supply", "asynchronous delivery"), ("learn", "best effort")])
    c.done("fig-ch08-fallacy-map.png")


def fig_reconnect():
    c = Seq(W, 1500, [
        ("cl", "Web client", "client"), ("gw", "API Gateway", "reuse"), ("ws", "chat-ws", "service"),
        ("dd", "connections", "store"), ("rt", "realtime", "service"), ("ht", "chat HTTP", "service"),
        ("db", "chat DB", "store")], head_w=146, head_h=64)
    c.title(f"8.2 {DOT} A dropped socket: reconnect, then catch up by seq",
            "fallacies 1 and 5: the network fails and the topology changes; the client repairs the gap")
    c.mark("connect")
    c.msg("cl", "gw", "wss /ws?token=JWT")
    c.msg("gw", "ws", "$connect")
    c.selfcall("ws", "verify JWT (JWKS cached)", dy=76)
    c.msg("ws", "dd", "put row, TTL 24 h")
    c.msg("cl", "ws", "heartbeat every 60 s", "event")
    c.mark("the socket drops; a push to it now fails")
    c.msg("rt", "gw", "PostToConnection")
    c.msg("gw", "rt", "410 GoneException", "reply")
    c.msg("rt", "dd", "forget the row")
    c.mark("reconnect and catch up")
    c.selfcall("cl", "wait 0.5 s, 1 s, 2 s ... 30 s", dy=76)
    c.msg("cl", "gw", "wss connect again")
    c.msg("gw", "ws", "$connect, new row")
    c.msg("cl", "ht", "GET /sync?since=cursor")
    c.msg("ht", "db", "seq > cursor")
    c.msg("db", "ht", "rows in seq order", "reply")
    c.msg("ht", "cl", "page + nextSince", "reply")
    c.selfcall("cl", "merge by seq; cursor = nextSince", dy=70)
    c.finish("Take-away: the server keeps no promise to a socket; seq lets the client find and fill any gap after it reconnects.",
             kinds=[("client", "Client"), ("reuse", "Managed service"), ("service", "Our Lambda code"), ("store", "Data store")],
             arrows=[("path", "call"), ("reply", "reply"), ("supply", "asynchronous message")])
    c.done("fig-ch08-reconnect.png")


def fig_send_tx():
    c = OttCanvas(W, 1100)
    c.title(f"8.3 {DOT} The send path: what is atomic, what is best effort",
            "one local transaction decides the message; what follows the commit can fail without losing it")
    c.box(130, 215, "Client", ["web or app"], "client", w=190, h=90)
    c.box(440, 215, "chat Lambda", ["membership check,", "banned-term check"], "service", w=250, h=104)
    c.group(600, 110, 1230, 420, "one ACID transaction in chat's database")
    c.box(760, 215, "chat.messages", ["INSERT; seq is", "an identity column"], "store", w=250, h=124)
    c.box(1075, 215, "unique key", ["conversation +", "client_msg_id"], "rule", w=250, h=104)
    c.box(920, 345, "trigger: summary", ["conversation row and", "last seq (D-41)"], "rule", w=290, h=104)
    c.edge("path", [(565, 215), (635, 215)])
    c.edge("path", [(130, 170), (130, 100), (440, 100), (440, 163)], "201 = ack: durably stored", 285, 92)
    c.edge("path", [(225, 235), (315, 235)])
    c.box(440, 560, "SNS and 5 SQS queues", ["one DLQ per consumer"], "queue", w=290, h=104)
    c.edge("learn", [(440, 267), (440, 508)])
    c.text(300, 395, "publish MessageSent", 15, "bold", "middle")
    c.text(300, 425, "awaited, errors swallowed", 15, "normal", "middle", "#455a64", "italic")
    c.group(700, 470, 1230, 680, "never eventually consistent")
    for i, t in enumerate(["membership check on every send (D-49)", "message order: server seq (D-48)",
                           "exception (D-129): the admin flag and", "blocks are copies in chat, up to a minute late"]):
        c.text(720, 535 + i * 30, t, 14.5, anchor="start")
    xs = [120, 350, 580, 810, 1040]
    for x, (n, l) in zip(xs, [("notification", "unread badge"), ("analytics", "daily figures"), ("moderation", "scan, retract"),
                              ("realtime", "push to sockets"), ("chat copy", "users, blocks")]):
        c.box(x, 830, n, [l], "service", w=205, h=90)
        c.edge("supply", [(x, 725), (x, 785)])
    c.line([(120, 725), (1040, 725)], "supply")
    c.edge("supply", [(440, 612), (440, 725)])
    c.label("supply", 900, 716, "eventually consistent: nobody waits for a statistic")
    c.note(625, 920, "Gap: commit and publish are two writes; the history read and /sync repair a lost event.")
    c.legend(960, "Take-away: the user's wait ends at the commit; a failed publish costs a late side effect, never the message.",
             kinds=[("client", "Client"), ("service", "Our Lambda code"), ("rule", "Database rule"),
                    ("store", "Data store"), ("queue", "Topic, queue")],
             arrows=[("path", "synchronous call or reply"), ("supply", "asynchronous delivery"), ("learn", "best effort")])
    c.done("fig-ch08-send-tx.png")


def fig_dlq():
    c = OttCanvas(W, 900)
    c.title(f"8.4 {DOT} A failing message: retry, DLQ, alarm",
            "one queue and one DLQ per consumer; a person is the last step")
    c.box(130, 200, "SNS topic", ["raw delivery"], "queue", w=180, h=96)
    c.box(410, 200, "SQS queue", ["visibility timeout", "max(30 s, 6 x timeout)"], "queue", w=250, h=104)
    c.box(740, 200, "Consumer Lambda", ["INSERT (event_id, handler)", "ON CONFLICT DO NOTHING"], "service", w=280, h=104)
    c.box(1080, 200, "Success", ["message deleted; failures", "returned as batchItemFailures"], "rule", w=270, h=104)
    c.edge("path", [(220, 200), (285, 200)]); c.edge("path", [(535, 200), (600, 200)]); c.edge("path", [(880, 200), (945, 200)])
    c.edge("learn", [(740, 252), (740, 330), (440, 330), (440, 252)], "failed item returns: deliveries 1 and 2", 590, 322)
    c.box(410, 520, "DLQ", ["after the 3rd delivery;", "kept 14 days; redrive", "from its own queue only"], "queue", w=280, h=120)
    c.edge("learn", [(340, 252), (340, 460)], "3rd failure", 262, 400)
    c.box(740, 520, "CloudWatch alarm", ["DLQ not empty, 5 min", "no notification target"], "rule", w=280, h=104)
    c.box(1080, 520, "Person", ["reads the message,", "fixes the cause, redrives"], "human", w=270, h=104)
    c.edge("path", [(550, 520), (600, 520)]); c.edge("path", [(880, 520), (945, 520)])
    c.note(625, 640, "Case, ticket #32: moderation had no CHAT_API_BASE_URL, so every invocation failed at load:")
    c.note(625, 672, "31 invocations, 0 successes, 7 messages parked. The alarm existed; nobody was subscribed.")
    c.legend(710, "Take-away: three deliveries and a DLQ keep a poison message from looping; only an alarm with a reader makes it visible.",
             kinds=[("queue", "Topic, queue"), ("service", "Our Lambda code"), ("rule", "Rule, alarm"), ("human", "Person")],
             arrows=[("path", "normal delivery"), ("learn", "retry, escalation")])
    c.done("fig-ch08-dlq.png")


def fig_trace():
    c = OttCanvas(W, 900)
    c.title(f"8.5 {DOT} Logging and tracing: built and planned",
            "one request would leave a log line per hop, joined by a traceId; the joining is not wired today")
    xs = [125, 360, 595, 830, 1065]
    for x, (n, k) in zip(xs, [("Client", "client"), ("CloudFront", "reuse"), ("chat Lambda", "service"),
                              ("SNS, SQS", "queue"), ("Consumer", "service")]):
        c.box(x, 190, n, [], k, w=190, h=80)
    for i, (a, b) in enumerate(zip(xs, xs[1:])):
        c.edge("supply" if i == 2 else "path", [(a + 95, 190), (b - 95, 190)])
    c.text(44, 300, "planned, not built", 17, "bold", "start", "#455a64")
    c.box(360, 410, "traceId at the edge", ["sent as a header"], "planned", w=220, h=96)
    c.box(595, 410, "call the logger", ["9 entrypoints use", "console.error today"], "planned", w=220, h=96)
    c.box(830, 410, "traceId in events", ["no field in any", "event contract"], "planned", w=220, h=96)
    c.box(1065, 410, "X-Ray tracing", ["NFR-14; none in", "Terraform"], "planned", w=220, h=96)
    for x in (360, 595, 830, 1065):
        c.edge("learn", [(x, 362), (x, 230)])
    c.text(44, 520, "built", 17, "bold", "start", "#455a64")
    c.box(200, 620, "Errors alarm", ["1-minute period; drives", "the rollback watch"], "rule", w=300, h=104)
    c.box(595, 620, "logger with traceId", ["pino JSON, traceId on every", "line, token redacted"], "service", w=330, h=104)
    c.box(1030, 620, "CloudWatch Logs", ["one group per function,", "7-day retention"], "store", w=300, h=124)
    c.edge("path", [(760, 620), (880, 620)])
    c.edge("learn", [(595, 458), (595, 568)])
    c.note(625, 735, "A single query across services is not possible; a request is followed by time and function name.")
    c.legend(770, "Take-away: NFR-14 is half done: the logging library and the alarms exist, the id that would join the hops does not.",
             kinds=[("client", "Client"), ("reuse", "Managed service"), ("service", "Built, our code"), ("queue", "Queue"),
                    ("store", "Data store"), ("rule", "Alarm"), ("planned", "Planned, not built")],
             arrows=[("path", "synchronous call"), ("supply", "asynchronous delivery"), ("learn", "would carry the traceId")])
    c.done("fig-ch08-trace.png")


FUNCS = {"fallacy-map": fig_fallacy_map, "reconnect": fig_reconnect, "send-tx": fig_send_tx, "dlq": fig_dlq, "trace": fig_trace}

if __name__ == "__main__":
    for name in (sys.argv[1:] or FUNCS):
        FUNCS[name]()
