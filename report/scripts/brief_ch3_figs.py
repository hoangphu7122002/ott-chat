"""Figures for chapter 3 of the condensed report (architecture overview), drawn with the chapter 1-3 kit.
Run:  cd report/scripts && CHROME=/usr/bin/google-chrome python3 brief_ch3_figs.py

Facts, all read on main (2026-11-18):
- functions: services/*/internal/entrypoints/*/lambda.ts (14) and terraform/live/dev/{services,websocket,outbox,event-bus}.tf
- queues: terraform/live/dev/event-bus.tf consumers map (7), terraform/modules/event-bus (DLQ, maxReceiveCount 5, 14 days)
- outbox schedules: terraform/live/dev/outbox.tf (identity rate(1 minute), chat rate(60 minutes) + wake-up, D-145)
- event consumers: services/*/internal/adapters/inbound/sqs/{translate,handlers}.ts and
  services/moderation/internal/entrypoints/sqs/main.ts (each parser returns 'ignored' for other types)
- tables: CREATE TABLE statements in services/*/db/migrations and platform/db/migrations
"""
from ott_kit_c123 import Fig


def fig_container():
    c = Fig(1, "Container view (C4 level 2) of ott-chat",
            "four clients, edge, 4 deployed (+1 pending) HTTP + chat-ws, 2 relays, SNS topic, 7 consumers, stores", W=1400)
    # AWS icon badge in the top-right corner of a box (AWS Architecture Icons, see arch_icons.py)
    from arch_icons import _uri
    _box = c.box

    def box(cx, cy, title, lines, kind, *a, aws=None, **k):
        _box(cx, cy, title, lines, kind, *a, **k)
        if aws:
            w, h = k.get("w", 240), k.get("h", 84)
            c.out.append(f'<image href="{_uri(aws)}" x="{cx + w / 2 - 33}" y="{cy - h / 2 + 5}" width="27" height="27"/>')
    c.box = box
    # clients
    cl = [("Web app", "React 19, Vite"), ("Admin app", "React"), ("Android app", "Capacitor 8"), ("macOS app", "Swift")]
    cxs = [190, 470, 750, 1030]
    for (t, d), x in zip(cl, cxs):
        c.box(x, 128, t, [d], "client", w=210, h=62, title_size=15, line_gap=19)
        c.line([(x, 159), (x, 178)], "path")
    c.line([(190, 178), (1150, 178)], "path")
    c.edge("path", [(250, 178), (250, 208)], "HTTPS", 290, 196)
    c.edge("runtime", [(1150, 178), (1150, 208)], "WSS", 1190, 196)
    # edge
    c.box(250, 240, "CloudFront", ["web + admin, signed media URLs"], "external", w=270, h=62, title_size=15, line_gap=19, tag_text="EDGE", aws="cloudfront")
    c.box(700, 240, "API Gateway HTTP", ["routes /api/v1/*, throttling (D-148)"], "external", w=300, h=62, title_size=15, line_gap=19, tag_text="EDGE", aws="api-gateway")
    c.box(1150, 240, "API Gateway WebSocket", ["holds the sockets"], "external", w=260, h=62, title_size=15, line_gap=19, tag_text="EDGE", aws="api-gateway")
    c.edge("path", [(385, 240), (548, 240)], "origin secret", 466, 226)
    # request functions
    c.line([(700, 271), (700, 312)], "path")
    c.line([(130, 312), (780, 312)], "path")
    http = [(130, "identity-http", "Supabase"), (330, "analytics-http", "Neon analytics"), (530, "ai-http", "Supabase/Neon + AI"), (780, "chat-http", "Neon chat, S3, DynamoDB")]
    for x, t, d in http:
        c.edge("path", [(x, 312), (x, 336)])
        c.box(x, 380, t, ["Lambda", d], "service", w=190 if x != 780 else 210, h=84, title_size=15, line_gap=19, tag_text="FUNCTION", aws="lambda")
    c.edge("runtime", [(1150, 271), (1150, 336)])
    c.box(1150, 380, "chat-ws", ["Lambda", "DynamoDB, Neon chat"], "service", w=200, h=84, title_size=15, line_gap=19, tag_text="FUNCTION", aws="lambda")
    c.edge("path", [(675, 372), (627, 372)])
    c.note(651, 456, "service token", 12.5, anchor="middle")
    # outbox relays and topic
    c.box(130, 535, "identity-outbox", ["Lambda, minute + wake-up", "drains identity.outbox"], "service", w=200, h=84, title_size=15, line_gap=19, tag_text="FUNCTION", aws="lambda")
    c.box(1150, 535, "chat-outbox", ["Lambda, hourly + wake-up", "drains chat.outbox"], "service", w=210, h=84, title_size=15, line_gap=19, tag_text="FUNCTION", aws="lambda")
    c.box(640, 535, "SNS topic", ["one topic, 16 event types (D-181)"], "queue", w=480, h=64, title_size=15, line_gap=19, aws="sns")
    c.edge("path", [(230, 535), (398, 535)])
    c.edge("path", [(1045, 535), (882, 535)])
    c.edge("path", [(830, 422), (830, 501)])
    c.note(822, 470, "inline publish", 12.5, anchor="end")
    c.edge("path", [(885, 400), (1000, 400), (1000, 510), (1043, 510)])
    c.note(1008, 470, "wake-up", 12.5, anchor="start")
    # fan-out
    c.line([(640, 567), (640, 606)], "path")
    c.line([(110, 606), (1286, 606)], "path")
    c.label("event", 640, 600, "7 SQS queues, each with its own DLQ (5 deliveries, 14 days)", prefix=False)
    cons = [("notification-sqs", "Supabase/Neon D-184"), ("chat-sqs", "Neon chat, DynamoDB"), ("analytics-sqs", "Neon analytics"), ("identity-sqs", "Supabase, Auth"),
            ("media-sqs", "S3 media bucket"), ("moderation-sqs", "ledger; calls chat"), ("realtime-sqs", "DynamoDB; posts to WS")]
    for i, (t, d) in enumerate(cons):
        x = 110 + i * 196
        c.edge("event", [(x, 606), (x, 634)])
        c.box(x, 676, t, ["Lambda + queue", d], "service", w=184, h=80, title_size=14.5, line_gap=19, tag_text="FUNCTION", aws="lambda")
    # stores
    sts = [(170, "Supabase", ["Auth; identity (+ notif/ai", "until D-184 cutover)"], "external", 66),
           (440, "Neon chat", ["chat schema"], "external", 66), (680, "Neon analytics", ["analytics schema"], "external", 66),
           (930, "DynamoDB", ["socket connections, TTL"], "store", 84), (1190, "S3", ["web, admin, media, backup"], "store", 84)]
    for x, t, d, k, h in sts:
        c.box(x, 790, t, d, k, w=250 if x == 170 else 220, h=h if x != 170 else 80, title_size=15, line_gap=19,
              tag_text="RENTED DB" if k == "external" else None,
              aws={"DynamoDB": "dynamodb", "S3": "s3"}.get(t, "postgresql"))
    c.note(44, 872, "Each function names the stores it uses; arrows to the stores are left out. Three scheduled jobs are not drawn: keepalive, backup (D-151)", 13.5)
    c.note(44, 892, "and dr-restore (D-162). 17 deployed functions (18 declared with notification-http, D-189 pending apply); Neon notif/ai cutover pending (D-184).", 13.5)
    c.legend_block(926, [("client", "Client program", "CLIENT"), ("external", "Managed edge or rented database", "EDGE / RENTED DB"),
                         ("service", "Lambda function we wrote", "FUNCTION"), ("queue", "SNS topic", "QUEUE"), ("store", "AWS data store", "STORE")],
                   [("path", "request, publish or invoke"), ("runtime", "two-way connection"), ("event", "queue delivery")],
                   "Take-away: requests are answered synchronously; everything after the commit travels through one topic and seven queues.")
    c.save_fig("fig-b3-container")


EVENTS = [  # (event, publisher, path, consumers in CONS order)
    ("MessageSent", "chat", "inline", "notification analytics moderation realtime"),
    ("MessageEdited", "chat", "inline", "realtime"),
    ("MessageRetracted", "chat", "inline", "realtime"),
    ("ReactionAdded", "chat", "inline", "notification analytics realtime"),
    ("ReactionRemoved", "chat", "inline", "realtime"),
    ("ReadAdvanced", "chat", "inline", "realtime"),
    ("DeliveredAdvanced", "chat", "inline", "realtime"),
    ("PollChanged", "chat", "inline", "realtime"),
    ("PresenceChanged", "chat-ws", "inline", "realtime"),
    ("ConversationChanged", "chat", "outbox", "analytics"),
    ("ProfileChanged", "identity", "outbox", "chat analytics"),
    ("AdminChanged", "identity", "outbox", "chat analytics"),
    ("BlockChanged", "identity", "outbox", "chat"),
    ("FriendshipChanged", "identity", "outbox", "chat"),
    ("AccountDeleted", "identity", "outbox", "notification chat analytics media"),
    ("AccountDeletionStepReported", "chat, analytics, notification, media", "inline", "identity"),
]
CONS = ["notification", "chat", "analytics", "identity", "media", "moderation", "realtime"]


def fig_events():
    c = Fig(2, "Event catalogue: who publishes, who consumes",
            "16 event types on one SNS topic; PresenceChanged filters to realtime only (D-181); others reach all 7 queues", W=1400)
    x0, cw, y0 = 640, 106, 160
    c.text(40, y0 - 30, "Event type", 15, "bold", "start", "#455a64")
    c.text(330, y0 - 30, "Published by", 15, "bold", "start", "#455a64")
    c.text(560, y0 - 30, "Path", 15, "bold", "middle", "#455a64")
    for j, n in enumerate(CONS):
        c.text(x0 + j * cw + cw / 2, y0 - 30, n, 14, "bold", "middle", "#455a64")
    rh = 44
    for i, (e, p, path, cs) in enumerate(EVENTS):
        y = y0 + i * rh
        if i % 2 == 0:
            c.out.append(f'<rect x="24" y="{y - rh / 2 - 4}" width="1352" height="{rh}" fill="#f5f7f8" stroke="none"/>')
        c.text(40, y + 5, e, 15, "bold", "start")
        if len(p) > 12:
            c.text(330, y - 4, "chat, analytics,", 13, "normal", "start")
            c.text(330, y + 13, "notification, media", 13, "normal", "start")
        else:
            c.text(330, y + 5, p, 14.5, "normal", "start")
        if path == "outbox":
            c.out.append(f'<rect x="{560 - 38}" y="{y - 13}" width="76" height="24" fill="#ffffff" stroke="#263238" stroke-width="1.6"/>')
            c.text(560, y + 4, "outbox", 13, "bold", "middle")
        else:
            c.text(560, y + 4, "inline", 13, "normal", "middle", "#455a64", "italic")
        for j, n in enumerate(CONS):
            cx = x0 + j * cw + cw / 2
            if n in cs.split():
                c.out.append(f'<circle cx="{cx}" cy="{y - 4}" r="11" fill="#263238"/>')
            else:
                c.out.append(f'<circle cx="{cx}" cy="{y - 4}" r="3" fill="#b0bec5"/>')
    yb = y0 + len(EVENTS) * rh - 14
    c.line([(24, yb), (1376, yb)], "supply")
    c.text(40, yb + 26, "events handled", 14, "bold", "start", "#455a64")
    for j, n in enumerate(CONS):
        k = sum(1 for _, _, _, cs in EVENTS if n in cs.split())
        c.text(x0 + j * cw + cw / 2, yb + 26, str(k), 15, "bold", "middle")
    c.note(40, yb + 58, "Outbox: written by a trigger in the same transaction as the change, relayed to SNS (D-130). Inline: published by the use case after the commit,", 13.5)
    c.note(40, yb + 78, "best effort. The AccountDeleted row is written in identity's outbox inside the deletion transaction (D-147). PresenceChanged filters to realtime (D-181).", 13.5)
    # legend (hand-made: the marks are not boxes)
    ly = yb + 118
    c.text(44, ly, "What a mark means", 17, "bold", "start", "#455a64")
    c.out.append(f'<circle cx="60" cy="{ly + 30}" r="11" fill="#263238"/>')
    c.text(82, ly + 35, "the consumer acts on this event", 14.5, "normal", "start")
    c.out.append(f'<circle cx="370" cy="{ly + 30}" r="3" fill="#b0bec5"/>')
    c.text(386, ly + 35, "delivered, parsed as 'ignored', acknowledged", 14.5, "normal", "start")
    c.out.append(f'<rect x="770" y="{ly + 18}" width="76" height="24" fill="#ffffff" stroke="#263238" stroke-width="1.6"/>')
    c.text(808, ly + 35, "outbox", 13, "bold", "middle")
    c.text(860, ly + 35, "published through a transactional outbox", 14.5, "normal", "start")
    c.text(44, ly + 76, "Take-away: realtime handles 9 types and identity only 1; MessageSent wakes 4 consumers, and PresenceChanged goes only to realtime.", 15.5, "bold", "start", "#37474f")
    c.H = ly + 100
    c.save_fig("fig-b3-events")


def fig_ownership():
    c = Fig(3, "Data ownership: which service writes which store",
            "database per service (D-129); no foreign keys (D-104); a service never writes another service's schema", W=1600)
    c.group(24, 150, 650, 470, "Supabase (notif, ai -> Neon D-184 pending)")
    c.group(675, 150, 905, 470, "Neon ott-chat")
    c.group(930, 150, 1250, 470, "Neon ott-analytics")
    c.group(1275, 150, 1576, 470, "AWS")
    st = [(105, 150, "identity", ["11 tables incl.", "outbox, rate", "counters, QR"]), (260, 140, "notification", ["2 tables: inbox,", "devices (D-189)", "D-184 pending"]), (400, 120, "ai", ["4 tables", "D-184 pending"]),
          (560, 150, "public", ["processed_events", "(the ledger)"]),
          (790, 200, "chat", ["14 tables incl.", "outbox, copies,", "polls, bans"]),
          (1020, 160, "analytics", ["10 tables incl.", "copies of users,", "conversations"]), (1170, 130, "public", ["processed_", "events"]),
          (1350, 130, "DynamoDB", ["socket", "connections"]), (1495, 130, "S3 media", ["uploads,", "avatars"])]
    for x, w, t, d in st:
        c.box(x, 300, t, d, "store", w=w, h=150, title_size=15.5, line_gap=19)
    sy = 700
    svc = [(105, 140, "identity"), (260, 140, "notification"), (400, 120, "ai"), (530, 130, "moderation"), (660, 120, "realtime"),
           (800, 120, "chat"), (1020, 140, "analytics"), (1495, 130, "media")]
    for x, w, t in svc:
        c.box(x, sy, t, [], "service", w=w, h=56, title_size=15)
    for x in (105, 260, 400, 800, 1020, 1495):
        c.edge("path", [(x, sy - 28), (x, 378)])
    c.edge("supply", [(545, sy - 28), (545, 378)])
    c.edge("supply", [(620, sy - 28), (620, 378)])
    c.edge("path", [(830, sy + 28), (830, 750), (1330, 750), (1330, 378)])
    c.edge("supply", [(690, sy + 28), (690, 772), (1370, 772), (1370, 378)])
    c.note(632, 520, "claim (event_id, handler)", 13.5, anchor="start")
    c.note(1245, 742, "chat-ws writes", 13, anchor="middle")
    c.note(1000, 794, "realtime reads; deletes a stale row on 410", 13, anchor="middle")
    c.note(44, 830, "D-184 created Neon projects ott-notification and ott-ai (cutover pending). notification and analytics also claim events in their own ledger; media owns no schema.", 13.5)
    c.legend_block(866, [("service", "Service (code we wrote)", "SERVICE"), ("store", "Schema, table or bucket", "STORE")],
                   [("path", "writes, owns"), ("supply", "reads or claims, never owns")],
                   "Take-away: six of eight services own a store; moderation and realtime own none and only claim events or read connections.")
    c.save_fig("fig-b3-ownership")


if __name__ == "__main__":
    for f in (fig_container, fig_events, fig_ownership):
        f()
