"""Chapter 3 figures, drawn with the servant-thesis kit (see ott_kit_c123.py).
Run:  python3 report/scripts/ch03_figs.py     (needs Google Chrome)

Facts: docs/2026-11-15/{README,01-module-views,02-component-and-connector-views,03-allocation-views}.md and the
function list of terraform/live/dev/services.tf; instability values from docs/reference/architecture-audit-2026-10.md.
Every fact is listed in report/qa/03-factcheck.md.
"""
from ott_kit_c123 import Fig


def fig_four_dimensions():
    c = Fig(1, "The four dimensions of ott-chat", "structure, characteristics, decisions and design principles (Richards and Ford), filled in for this system")
    c.box(550, 300, "ott-chat", ["architecture"], "stage", w=190, h=84, title_size=18, tag_text="WHOLE")
    quad = [(255, 175, "Structure", ["distributed, service-based; event-driven; serverless", "8 services, about 16 functions, 3 PostgreSQL databases", "layered inside each service (ADR-001)"], "STYLE"),
            (845, 175, "Characteristics", ["driving: cost, deployability, data correctness", "supporting: performance, testability, evolvability,", "security, modularity (Chapter 2)"], "SUCCESS CRITERIA"),
            (255, 430, "Decisions", ["20 hard rules in AGENTS.md; decision log D-nnn", "seven ADRs", "a variance is a visible exception in review"], "RULES"),
            (845, 430, "Design principles", ["prefer asynchronous messaging between services", "keep handlers thin; rules live in use cases", "prefer a client-generated idempotency key"], "GUIDELINES")]
    for x, y, t, ls, tg in quad:
        c.box(x, y, t, ls, "service", w=470, h=130, title_size=18, tag_text=tg, line_gap=24)
    c.edge("path", [(490, 205), (520, 268)])
    c.edge("path", [(610, 205), (580, 268)])
    c.edge("path", [(490, 400), (520, 336)])
    c.edge("path", [(610, 400), (580, 336)])
    c.legend_block(540, [("service", "One of the four dimensions", "DIMENSION"), ("stage", "The architecture they define", "WHOLE")], [("path", "defines")],
                   "Take-away: a decision is a rule that needs a variance to break; a principle is a guideline that leaves room for judgement.")
    c.save_fig("fig-ch03-four-dimensions")


def fig_container():
    c = Fig(2, "Container view (C4 level 2)", "clients, gateways, the 14 backend functions drawn, in the order a request meets them, the event bus and the data stores")
    cl = [("Web SPA", "React 19, Vite"), ("Admin SPA", "React"), ("Apple app", "Swift, macOS 14, iOS 17"), ("Android app", "Capacitor 8")]
    cxs = [135, 355, 575, 795]
    for (t, d), x in zip(cl, cxs):
        c.box(x, 128, t, [d], "client", w=200, h=64, title_size=15, line_gap=19)
        c.line([(x, 160), (x, 175)], "path")
    c.line([(135, 175), (960, 175)], "path")
    c.edge("path", [(230, 175), (230, 205)], "HTTPS", 262, 190)
    c.edge("path", [(960, 175), (960, 205)], "WSS", 990, 190)
    c.box(170, 235, "CloudFront", ["CDN, TLS, 5 behaviours"], "external", w=220, h=64, title_size=15, line_gap=19, tag_text="EDGE")
    c.box(610, 235, "API Gateway HTTP", ["routes /api/v1/* by path"], "external", w=250, h=64, title_size=15, line_gap=19, tag_text="EDGE")
    c.box(960, 235, "API Gateway WS", ["holds the sockets"], "external", w=220, h=64, title_size=15, line_gap=19, tag_text="EDGE")
    c.edge("path", [(280, 235), (485, 235)], "origin secret", 382, 219)
    # services
    fx = [120, 335, 550, 765, 980]
    http = [("identity-http", "Supabase"), ("analytics-http", "Neon analytics"), ("ai-http", "Supabase, AI vendor"), ("chat-http", "Neon chat, S3, DynamoDB"), ("chat-ws", "DynamoDB, Neon chat")]
    c.line([(610, 267), (610, 305)], "path")
    c.line([(120, 305), (765, 305)], "path")
    for (t, d), x in zip(http[:4], fx[:4]):
        c.edge("path", [(x, 305), (x, 332)])
        c.box(x, 375, t, ["TypeScript, Lambda", d], "service", w=190, h=86, title_size=15, line_gap=19, tag_text="FUNCTION")
    c.edge("runtime", [(960, 267), (960, 332)], "", 0, 0)
    c.box(980, 375, "chat-ws", ["TypeScript, Lambda", "DynamoDB, Neon chat"], "service", w=190, h=86, title_size=15, line_gap=19, tag_text="FUNCTION")
    c.edge("path", [(670, 395), (646, 395)])
    # bus
    c.box(120, 520, "identity-outbox", ["Lambda, every minute", "Supabase"], "service", w=190, h=84, title_size=15, line_gap=19, tag_text="FUNCTION")
    c.box(980, 520, "chat-outbox", ["Lambda, hourly + on write", "Neon chat"], "service", w=210, h=84, title_size=15, line_gap=19, tag_text="FUNCTION")
    c.box(550, 520, "SNS topic ott-events", ["11 event types, raw delivery"], "queue", w=500, h=70, title_size=15, line_gap=19)
    c.edge("path", [(215, 520), (300, 520)])
    c.edge("path", [(885, 520), (800, 520)])
    c.edge("path", [(765, 418), (765, 485)], "MessageSent, reactions", 880, 452)
    c.line([(550, 555), (550, 595)], "path")
    c.line([(85, 595), (1015, 595)], "path")
    c.label("event", 550, 589, "seven SQS queues, each with a DLQ", prefix=False)
    cons = [("notification-sqs", "Supabase"), ("moderation-sqs", "calls chat-http"), ("realtime-sqs", "DynamoDB"), ("analytics-sqs", "Neon analytics"), ("chat-sqs", "Neon chat"), ("identity-sqs", "Supabase"), ("media-sqs", "S3")]
    for i, (t, d) in enumerate(cons):
        x = 85 + i * 155
        c.edge("event", [(x, 595), (x, 628)])
        c.box(x, 668, t, ["SQS trigger", d], "service", w=146, h=80, title_size=13.5, line_gap=19, tag_text="FUNCTION")
    # stores
    sts = [("S3", "web, admin, media"), ("Supabase", "Auth + PostgreSQL"), ("Neon chat", "chat schema"), ("Neon analytics", "analytics schema"), ("DynamoDB", "connections, TTL")]
    sx = [100, 305, 510, 715, 920]
    for (t, d), x in zip(sts, sx):
        c.box(x, 810, t, [d], "store" if t in ("S3", "DynamoDB") else "external", w=180, h=84 if t in ("S3", "DynamoDB") else 66, title_size=15, line_gap=19)
    c.line([(170, 267), (170, 285)], "path") if False else None
    c.poly = None
    c.line([(60, 235), (14, 235), (14, 790)], "path")
    c.edge("path", [(14, 790), (30, 790)])
    c.label("path", 14, 270, "bundles, media", anchor="start", prefix=False) if False else None
    c.note(44, 905, "Each function box names the stores it uses; arrows to the stores are left out. chat-http calls ai-http, and moderation-sqs calls chat-http, with a service token (D-115, D-143).", 13.5)
    c.note(44, 926, "Not drawn: keepalive (daily) and backup (daily), two more functions, so about 16 in all. CloudFront also serves the admin application from its own distribution.", 13.5)
    c.legend_block(950, [("client", "Client program", "CLIENT"), ("external", "Edge service or rented database", "EXTERNAL"), ("service", "Deployed function", "FUNCTION"), ("queue", "SNS topic", "QUEUE"), ("store", "AWS data store", "STORE")],
                   [("path", "request or publish"), ("runtime", "two-way connection"), ("event", "queue delivery")],
                   "Take-away: about 16 functions, four kinds of trigger and one event bus; a function calls another only over HTTP.")
    c.save_fig("fig-ch03-container")


def fig_module_view():
    c = Fig(3, "Module view: layers and the dependency rule", "one service drawn as four layers, the shared modules, and the instability of every layer (I = Ce / (Ca + Ce))")
    layers = [("entrypoints", "composition roots, Lambda handlers", "100 %"), ("adapters", "inbound and outbound, never import each other", "89 %"),
              ("application", "use cases and port interfaces", "69 %"), ("domain", "entities and rules, standard library only", "11 %")]
    c.note(25, 112, "services/chat/internal/", 14, bold=True, italic=False)
    for i, (n, d, iv) in enumerate(layers):
        y = 170 + i * 105
        c.box(190, y, n, [d, "I = " + iv + " in chat"], "service", w=330, h=80, title_size=16, line_gap=19, tag_text="LAYER")
        if i < 3:
            c.edge("path", [(190, y + 40), (190, y + 65)])
    c.box(490, 170, "platform/", ["HTTP, Postgres, storage", "I = 18 %"], "stage", w=190, h=80, title_size=16, line_gap=19, tag_text="SHARED")
    c.box(490, 275, "contract/", ["events and API shapes", "the only public module"], "stage", w=190, h=80, title_size=16, line_gap=19, tag_text="PUBLIC")
    c.box(490, 485, "kernel/", ["Result, errors, ids, clock", "Ca 183, Ce 0, I = 0 %"], "stage", w=190, h=80, title_size=16, line_gap=19, tag_text="SHARED")
    c.edge("supply", [(355, 170), (393, 170)])
    c.edge("supply", [(355, 275), (393, 275)])
    c.edge("supply", [(355, 380), (393, 300)])
    c.edge("supply", [(355, 485), (393, 485)])
    c.edge("supply", [(355, 400), (393, 470)])
    c.text(620, 112, "Instability by layer, October 2026 audit (%)", 14.5, "bold", "start", "#455a64")
    cols = ["domain", "app", "adapters", "entry"]
    for j, t in enumerate(cols):
        c.text(800 + j * 78, 150, t, 12.5, "bold", "middle")
    rows = [("analytics", [0, 56, 92, 100]), ("chat", [11, 69, 89, 100]), ("identity", [14, 63, 92, 100]), ("moderation", [0, 50, 78, 100]), ("notification", [20, 58, 87, 100]), ("realtime", [0, 71, 86, 100])]
    for i, (n, v) in enumerate(rows):
        y = 190 + i * 46
        c.text(620, y + 5, n, 14, "normal", "start")
        for j, x in enumerate(v):
            cx = 800 + j * 78
            c.out.append(f'<rect x="{cx - 30}" y="{y - 17}" width="60" height="32" fill="#ffffff" stroke="#455a64" stroke-width="1.4"/>')
            c.out.append(f'<rect x="{cx - 30}" y="{y - 17}" width="{60 * x / 100}" height="32" fill="#b0bec5" stroke="none" opacity="0.8"/>')
            c.text(cx, y + 5, str(x), 13.5, "bold", "middle")
    c.note(620, 480, "kernel I = 0 %; platform I = 18 % (postgres 7 %, http 19 %).", 13)
    c.note(620, 500, "Instability rises from domain to entry in every service.", 13)
    c.legend_block(590, [("service", "Layer of a service", "LAYER"), ("stage", "Shared or public module", "SHARED")], [("path", "imports, always inward"), ("supply", "may import")],
                   "Take-away: dependencies point inward, and instability rises from 0 to 20 % in the domain layer to 100 % at the entrypoints.")
    c.save_fig("fig-ch03-module-view")


def fig_event_matrix():
    c = Fig(4, "Component-and-connector view: the event bus", "who publishes which event and which queue consumes it; every consumer reads every event and filters in code")
    flow = [("Producer", ["chat-http, outbox relays,", "consumers (reports)"], "service"), ("SNS topic", ["raw delivery"], "queue"), ("SQS queue + DLQ", ["maxReceiveCount 3,", "14-day retention"], "queue"), ("Consumer Lambda", ["idempotent on", "(event_id, handler)"], "service")]
    for i, (t, d, k) in enumerate(flow):
        x = 150 + i * 267
        c.box(x, 130, t, d, k, w=210, h=76, title_size=15, line_gap=19, tag_text="FUNCTION" if k == "service" else None)
        if i < 3:
            c.edge("path" if i < 1 else "event", [(x + 105, 130), (x + 162, 130)])
    c.note(550, 195, "failures after three tries go to the DLQ; an alarm fires; a person redrives (D-57)", 13.5, anchor="middle")
    cons = ["realtime", "notific.", "analytics", "moderation", "chat", "identity", "media"]
    ev = [("MessageSent", "chat-http", [1, 1, 1, 1, 0, 0, 0]), ("MessageEdited", "chat-http", [1, 0, 0, 0, 0, 0, 0]), ("ReactionAdded", "chat-http", [1, 1, 1, 0, 0, 0, 0]),
          ("ReactionRemoved", "chat-http", [1, 0, 0, 0, 0, 0, 0]), ("ReadAdvanced", "chat-http", [1, 0, 0, 0, 0, 0, 0]), ("ConversationChanged", "chat-outbox", [0, 0, 1, 0, 0, 0, 0]),
          ("ProfileChanged", "identity-outbox", [0, 0, 1, 0, 1, 0, 0]), ("AdminChanged", "identity-outbox", [0, 0, 1, 0, 1, 0, 0]), ("BlockChanged", "identity-outbox", [0, 0, 0, 0, 1, 0, 0]),
          ("AccountDeleted", "identity-outbox", [0, 1, 1, 0, 1, 0, 1]), ("AccountDeletionStepReported", "four consumers", [0, 0, 0, 0, 0, 1, 0])]
    x0, cw, y0, rh = 500, 82, 275, 36
    c.text(30, y0 - 22, "Event", 14, "bold", "start", "#455a64")
    c.text(290, y0 - 22, "Published by", 14, "bold", "start", "#455a64")
    for j, n in enumerate(cons):
        c.text(x0 + j * cw + cw / 2, y0 - 22, n, 13, "bold", "middle", "#455a64")
    for i, (e, p, v) in enumerate(ev):
        y = y0 + i * rh
        c.line([(20, y - 18), (1085, y - 18)], "supply")
        c.text(30, y + 6, e, 14, "bold", "start")
        c.text(290, y + 6, p, 13.5, "normal", "start")
        for j, m in enumerate(v):
            if m:
                c.out.append(f'<circle cx="{x0 + j * cw + cw / 2}" cy="{y}" r="10" fill="#263238"/>')
    yend = y0 + len(ev) * rh
    c.line([(20, yend - 18), (1085, yend - 18)], "supply")
    c.note(30, yend + 6, "Sources: the contract folders and the consumers' parsers on main (7512db1, 18 Nov 2026). MessageRetracted is not an event on main.", 13)
    c.note(30, yend + 26, "AccountDeletionStepReported is published by chat, analytics, notification and media; only identity consumes it (D-147).", 13)
    ly = yend + 56
    c.legend_block(ly, [("service", "Component that runs our code", "FUNCTION"), ("queue", "Bus or queue", "QUEUE")], [("path", "publish"), ("event", "queue delivery")],
                   "Take-away: eleven event types and seven queues; MessageSent has four consumers, so each send causes four queue-triggered invocations.")
    c.save_fig("fig-ch03-event-matrix")


def fig_allocation():
    c = Fig(5, "Allocation view: where the software runs", "one cloud region without a VPC, two managed databases, the user devices, and the build and deploy tools")
    c.group(15, 105, 480, 200, "End-user devices")
    for i, (t, d) in enumerate([("Browsers", "web and admin"), ("Apple devices", "macOS, iOS"), ("Android", "Capacitor APK")]):
        c.box(95 + i * 150, 158, t, [d], "client", w=140, h=62, title_size=13.5, line_gap=17, tag=False)
    c.group(520, 105, 1085, 200, "Build and deploy (developer machine, GitHub Actions)")
    for i, (t, d) in enumerate([("Terraform", "infrastructure only"), ("esbuild + scripts", "zip, alias, rollback"), ("GitHub Actions", "Deploy to Dev")]):
        c.box(615 + i * 185, 158, t, [d], "doc", w=170, h=62, title_size=13.5, line_gap=17, tag=False)
    c.group(15, 260, 1085, 640, "AWS ap-southeast-1, account ott-, no VPC (D-42)")
    edge = [("CloudFront chat", "web, /api, /uploads"), ("CloudFront admin", "admin SPA, /api"), ("API Gateway HTTP", "origin check, routes"), ("API Gateway WS", "$connect, heartbeat")]
    for i, (t, d) in enumerate(edge):
        c.box(150 + i * 265, 325, t, [d], "external", w=235, h=66, title_size=14.5, line_gap=18, tag_text="NODE")
    lam = [("4 HTTP", ["identity, chat,", "analytics, ai"]), ("1 WebSocket", ["chat-ws"]), ("7 SQS consumers", ["notification, chat, analytics,", "identity, moderation,", "realtime, media"]), ("4 scheduled", ["two outbox relays,", "keepalive, backup"])]
    for i, (t, d) in enumerate(lam):
        c.box(150 + i * 265, 438, t + " Lambda", d, "service", w=235, h=98, title_size=14.5, line_gap=18, tag_text="FUNCTIONS")
    c.box(150, 575, "SNS + 7 SQS", ["7 DLQ with alarms"], "queue", w=235, h=64, title_size=14, line_gap=18)
    c.box(415, 575, "DynamoDB", ["connections, TTL"], "store", w=190, h=84, title_size=14, line_gap=18)
    c.box(680, 575, "S3, three buckets", ["web, admin, media"], "store", w=200, h=84, title_size=14, line_gap=18)
    c.box(930, 575, "SSM, CloudWatch", ["secrets, flags, alarms"], "doc", w=235, h=64, title_size=14, line_gap=18, tag_text="CONFIG")
    c.group(15, 665, 1085, 765, "Managed outside AWS")
    for i, (t, d) in enumerate([("Supabase", "Auth + PostgreSQL"), ("Neon chat", "PG 17, free plan"), ("Neon analytics", "PG 17, free plan"), ("AI vendors", "OpenAI, Google Gemini")]):
        c.box(150 + i * 265, 722, t, [d], "external", w=235, h=62, title_size=14, line_gap=18, tag_text="EXTERNAL")
    c.edge("runtime", [(150, 205), (150, 292)], "HTTPS, WSS", 235, 235)
    c.edge("path", [(800, 205), (800, 258)], "deploy", 850, 232)
    c.edge("path", [(300, 655), (300, 692)])
    c.legend_block(790, [("client", "Device program", "CLIENT"), ("doc", "Tool or configuration", "CONFIG"), ("external", "Cloud node or rented system", "NODE"), ("service", "Deployed functions", "FUNCTIONS"), ("queue", "Queues", "QUEUE"), ("store", "Data store", "STORE")],
                   [("path", "deploy or connect"), ("runtime", "two-way connection")],
                   "Take-away: one region and one environment (dev, D-141); the databases and the AI models are outside AWS.")
    c.save_fig("fig-ch03-allocation")


if __name__ == "__main__":
    for f in (fig_four_dimensions, fig_container, fig_module_view, fig_event_matrix, fig_allocation):
        f()
