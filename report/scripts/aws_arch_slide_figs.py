"""Slide diagrams (AWS style), batch 1: moderation, outbox, trust path, latency, backups, CI/CD, terraform, services.

Run: cd report/scripts && python3 aws_arch_slide_figs.py [name ...]
Facts: the slide texts in report/presentation/deck/slides, docs/decisions.md, terraform/live/dev, docs/ops/disaster-recovery.md.
"""
import sys
from aws_arch_slide_kit import *  # noqa: F401,F403

FIGS = {}


def fig(f):
    FIGS[f.__name__] = f
    return f


@fig
def moderation():
    c = SF(760)
    bot = c.legend([
        "Client POSTs; API Gateway hands the call to the chat Lambda",
        "Tier 1: built-in + editable banned terms (D-187) before INSERT",
        "INSERT, then the ack goes back to the client",
        "chat publishes MessageSent to SNS, then SQS",
        "Tier 2: moderation scans MessageSent.preview (≤ 140 chars)",
        "PATCH to chat: retract, push live, /sync for offline",
        "Admin console: approve or reject, or edit banned terms",
        "Audit row appended; only \"removed by mistake\" restores",
    ], kinds=("req", "async", "fail"), cols=2)
    c.kind_names["fail"] = "retraction"
    c.legend  # noqa
    c.shell(bot, left=("Clients", 140), right=("Outside AWS (rented)", 190))
    R = 1508
    y1, y2, y3 = 168, 346, 524
    c.lane(194, y1 - 62, "TIER 1  ·  SYNC, BEFORE THE WRITE", AZBLUE)
    c.lane(194, y2 - 62, "TIER 2  ·  ASYNC, AS THE NET", PURPLE)
    c.lane(194, y3 - 62, "REVIEW  ·  A PERSON DECIDES", GREEN)
    c.sep(y1 + 90, 190, 1490)
    c.sep(y2 + 90, 190, 1490)
    c.n("web", 82, y1, "client", "Web app", ["browser"])
    c.n("agw1", 330, y1, "api-gateway", "API Gateway", ["HTTP"])
    c.n("chat1", 620, y1, "lambda", "chat Lambda", ["sendMessage"])
    c.box("ban", 940, y1, 300, 78, "banned-term check", ["reads the editable list,", "whole words"], color=TEAL, dash="6,4", badge=2)
    c.n("neon", 1625, y2, "postgresql", "Neon Postgres", ["messages, reviews,", "banned_terms"])
    c.a("web", "agw1", "req", "POST", badge=1)
    c.a("agw1", "chat1")
    c.a("chat1", "ban")
    c.a("ban", "neon", "req", "INSERT, then ack", via=[(R, y1), (R, y2)], badge=3, lpos=(1265, y1 - 10))
    # tier 2
    c.n("sns", 620, y2, "sns", "SNS events topic", ["MessageSent"])
    c.n("sqs", 880, y2, "sqs", "moderation queue", ["+ DLQ"])
    c.n("mod", 1120, y2, "lambda", "moderation Lambda", ["scans preview", "(≤ 140 chars)"], badge=5)
    c.n("chat2", 1360, y2, "lambda", "chat Lambda", ["sets changed_seq"])
    c.a("chat1", "sns", "async", "MessageSent", badge=4)
    c.a("sns", "sqs", "async")
    c.a("sqs", "mod", "async")
    c.a("mod", "chat2", "fail", "service token", badge=6)
    c.a("chat2", "neon", "fail", "retract")
    # review
    c.n("adm", 82, y3, "client", "Admin", ["console, browser"])
    c.n("cf", 330, y3, "cloudfront", "CloudFront")
    c.n("agw2", 570, y3, "api-gateway", "API Gateway", ["HTTP"])
    c.n("chat3", 830, y3, "lambda", "chat admin route", ["review, terms"], badge=None)
    c.a("adm", "cf", "req", "review, or edit list", badge=7)
    c.a("cf", "agw2")
    c.a("agw2", "chat3")
    c.a("chat3", "neon", "req", "append an audit row", via=[(R, y3), (R, y2)], badge=8, lpos=(1190, y3 - 10))
    c.done("moderation")


@fig
def outbox():
    c = SF(760)
    bot = c.legend([
        "Service writes its row and an outbox row in one transaction",
        "EventBridge wakes the relay after a write; a 1-minute schedule is the net",
        "Relay Lambda reads 100 rows (SKIP LOCKED) and publishes to SNS",
        "SNS (16 event types) fans out to 7 SQS queues, one per consumer",
        "7 consumers claim (event_id, handler) in a ledger: a replay is harmless",
        "After 5 failed deliveries the message waits in the DLQ for 14 days",
        "CloudWatch alarms on the first DLQ message; SNS e-mails a person",
    ], kinds=("req", "async", "fail"), cols=2)
    c.shell(bot, left=("Database (rented)", 190), right=("People", 170))
    y1, y2, y3 = 160, 335, 500
    c.n("svc", 380, y1, "lambda", "service Lambda", ["chat or identity"])
    c.n("db", 105, y2, "postgresql", "Service Postgres", ["state row +", "outbox row"])
    c.n("relay", 380, y2, "lambda", "outbox relay", ["SKIP LOCKED,", "100 rows"])
    c.n("eb", 380, y3, "eventbridge", "EventBridge", ["wake after a write,", "1-minute schedule"])
    c.n("sns", 660, y2, "sns", "SNS events topic", ["16 event types"])
    c.n("sqs", 930, y2, "sqs", "7 SQS queues", ["one per consumer", "6 skip PresenceChanged"])
    c.n("con", 1210, y2, "lambda", "7 consumers", ["ledger (event_id,", "handler)"], badge=5)
    c.n("dlq", 930, y3, "sqs", "7 dead-letter queues", ["after 5 deliveries,", "kept 14 days"], dlq=True)
    c.n("cw", 1210, y3, "cloudwatch", "CloudWatch alarm", ["first message"])
    c.n("alert", 1440, y3, "sns", "SNS alerts topic", ["ott-alerts-dev"])
    c.n("ppl", 1635, y3, "users", "A person", ["e-mail"], size=56)
    c.a("svc", "db", "req", "one tx", via=[(105, y1)], badge=1, lpos=(232, y1 - 9))
    c.a("relay", "db", "req", "poll", lpos=(242, y2 - 9))
    c.a("eb", "relay", "req", badge=2, lpos=(398, 455, "start"), bpos=(350, 440))
    c.a("relay", "sns", "req", "publish", badge=3)
    c.a("sns", "sqs", "async", "fan out", badge=4)
    c.a("sqs", "con", "async", "deliver")
    c.a("sqs", "dlq", "fail", badge=6, lpos=None)
    c.a("dlq", "cw", "fail")
    c.a("cw", "alert", "fail", badge=7)
    c.a("alert", "ppl", "fail")
    c.done("outbox")


@fig
def trust():
    c = SF(760)
    bot = c.legend([
        "CloudFront: the one public front door",
        "Origin header: API Gateway refuses callers that skipped CloudFront",
        "JWT verified in every service: signature, issuer, expiry",
        "Rights checked in the use case: membership, owner, admin, block",
        "Input validated: request schema, presigned-POST limits",
        "One IAM role per function: logs plus what the service needs",
        "Narrow Postgres roles (next: one role per schema, D-100)",
    ], kinds=("req", "fail"), cols=2)
    c.kind_names["fail"] = "service call (X-Ott-Service-Token)"
    c.shell(bot, left=("Clients", 140), right=("Outside AWS (rented)", 190))
    R = 1508
    y1, y2, y3 = 168, 346, 524
    c.lane(194, y1 - 62, "HTTP", AZBLUE)
    c.lane(194, y2 - 62, "WEBSOCKET", PURPLE)
    c.lane(194, y3 - 62, "SERVICE CALL", RED)
    c.sep(y1 + 90, 190, 1490)
    c.sep(y2 + 90, 190, 1490)
    c.n("web", 82, y1, "client", "Browser", ["JWT in the header"])
    c.n("cf", 330, y1, "cloudfront", "CloudFront", ["adds origin header"], badge=1)
    c.n("agw", 580, y1, "api-gateway", "API Gateway", ["checks origin header"], badge=2)
    c.n("lam", 840, y1, "lambda", "Lambda", ["verifies JWT,", "validates input"], badge=3)
    c.icon(912, y1 - 36, "iam", 36)
    c.step(940, y1 - 40, 6)
    c.step(906, y1 + 34, 5)
    c.box("uc", 1120, y1, 250, 72, "use case", ["membership, owner,", "admin, block"], color=TEAL, badge=4)
    c.n("pg", 1625, y2, "postgresql", "Postgres", ["own schema"], badge=7)
    c.a("web", "cf", "req", "HTTPS")
    c.a("cf", "agw")
    c.a("agw", "lam")
    c.a("lam", "uc")
    c.a("uc", "pg", "req", via=[(R, y1), (R, y2)])
    c.n("ws", 82, y2, "client", "Browser", ["token in the URL"])
    c.n("wagw", 580, y2, "api-gateway", "API Gateway WebSocket", ["wss"])
    c.n("wl", 840, y2, "lambda", "chat-ws", ["verifies the JWT"], badge=3)
    c.n("ddb", 1100, y2, "dynamodb", "DynamoDB", ["connection rows"])
    c.a("ws", "wagw", "req", "wss, ?token=")
    c.a("wagw", "wl")
    c.a("wl", "ddb")
    c.n("mod", 330, y3, "lambda", "moderation Lambda", ["consumer"])
    c.n("cf2", 580, y3, "cloudfront", "CloudFront")
    c.n("agw2", 830, y3, "api-gateway", "API Gateway", ["HTTP"])
    c.n("chat", 1090, y3, "lambda", "chat Lambda", ["checks the token"], badge=3)
    c.a("mod", "cf2", "fail", "X-Ott-Service-Token")
    c.a("cf2", "agw2", "fail")
    c.a("agw2", "chat", "fail")
    c.a("chat", "pg", "req", via=[(R, y3), (R, y2)])
    c.done("trust")


@fig
def latency():
    c = SF(760)
    bot = c.legend([
        "HTTP send path: POST, INSERT, ack (55 to 80 ms warm by design)",
        "Cold start: the first call after idle is slower; a keepalive ping pre-warms",
        "Inline publish to SNS after the commit; /sync repairs a miss",
        "SNS to SQS to the realtime Lambda (queue, then function)",
        "DynamoDB lookup: which sockets belong to the members",
        "WebSocket API Gateway posts one frame per socket",
    ], kinds=("req", "async"), cols=2)
    c.shell(bot, left=("Clients", 140), right=("Outside AWS (rented)", 190))
    y1, y2, y3 = 168, 372, 548
    c.lane(194, y1 - 62, "SEND  ·  CLIENT WAITS FOR THE ACK", AZBLUE)
    c.lane(194, y2 - 62, "DELIVERY  ·  AFTER THE ACK", PURPLE)
    c.sep(y1 + 118, 190, 1490)
    c.n("web", 82, y1, "client", "Web app", ["sender"])
    c.n("agw", 560, y1, "api-gateway", "API Gateway", ["HTTP"])
    c.n("chat", 1100, y1, "lambda", "chat Lambda", ["ack after INSERT"], badge=2)
    c.n("neon", 1625, y1, "postgresql", "Neon Postgres", ["chat"])
    c.a("web", "agw", "req", "POST /messages", badge=1)
    c.a("agw", "chat")
    c.a("chat", "neon", "req", "INSERT")
    c.n("sns", 1100, y2, "sns", "SNS events topic", ["MessageSent"])
    c.n("sqs", 840, y2, "sqs", "realtime queue")
    c.n("rt", 580, y2, "lambda", "realtime Lambda", ["finds member sockets"])
    c.n("wagw", 320, y2, "api-gateway", "WebSocket API", ["PostToConnection"], badge=6)
    c.n("rcv", 82, y2, "client", "Web app", ["receivers' sockets"])
    c.n("ddb", 580, y3, "dynamodb", "DynamoDB", ["user to connection ids"])
    c.a("chat", "sns", "async", "inline publish", badge=3)
    c.a("sns", "sqs", "async", badge=4)
    c.a("sqs", "rt", "async")
    c.a("rt", "wagw", "req")
    c.a("wagw", "rcv", "req", "frame")
    c.a("rt", "ddb", "req", "lookup", both=True, badge=5)
    c.box("m1", 1330, 520, 270, 84, "Measured on dev", ["POST /messages p50 113 ms", "send to frame median 626 ms"], color=GREEN, ts=16.5)
    c.done("latency")


@fig
def backups():
    c = SF(760)
    c.kind_names["req"] = "dump, copy or restore"
    bot = c.legend([
        "Backup Lambda dumps every database daily at 19:00 UTC",
        "One gzip per table plus a manifest lands in S3 Singapore (versioned)",
        "Cross-region replication copies it to S3 Sydney",
        "Restore Lambda (20:00 UTC) loads the newest complete dump",
        "Sydney standbys: row counts checked; two new Neon projects added with D-184",
    ], kinds=("req",), cols=2)
    c.shell(bot, left=("Databases (rented)", 180), right=("Standby (Sydney)", 190), region_frame=False)
    x0, x1 = 214, 1496
    c.group(x0 + 10, 48, x1 - 10, 318, "Region ap-southeast-1 (Singapore)", stroke=TEAL, dash="7,5", size=16)
    c.group(x0 + 10, 332, x1 - 10, bot - 10, "Region ap-southeast-2 (Sydney)", stroke=TEAL, dash="7,5", size=16)
    yA, yB = 190, 482
    srcs = (("Supabase", ["identity"], 92), ("Neon chat", ["ott-chat"], 200), ("Neon analytics", ["ott-analytics"], 308),
            ("Neon notification", ["added D-184"], 416), ("Neon ai", ["added D-184"], 524))
    for i, (t, sb, y) in enumerate(srcs):
        c.n(f"src{i}", 100, y, "postgresql", t, sb, size=52)
    c.n("bk", 360, yA, "lambda", "backup Lambda", ["19:00 UTC daily"], badge=1)
    c.n("s3a", 700, yA, "s3", "S3 Singapore", ["versioned, private", "gzip per table + manifest"], badge=2)
    c.n("rs", 1100, yA, "lambda", "restore Lambda", ["20:00 UTC daily"], badge=4)
    c.n("s3b", 700, yB, "s3", "S3 Sydney", ["replica, versioned"], badge=None)
    for i, (t, sb, y) in enumerate(srcs):
        c.a(f"src{i}", "bk", "req", via=[(202, y), (202, yA)])
    c.a("bk", "s3a", "req", "dump")
    c.a("s3a", "s3b", "req", "cross-region replication", badge=3, lpos=(712, 372, "start"))
    c.a("s3b", "rs", "req", "newest complete dump", via=[(940, yB), (940, yA)], lpos=(956, 430, "start"))
    sbs = (("Supabase", ["identity only"], 92), ("Neon chat", ["9 tables, 800 rows", "11 s"], 200),
           ("Neon analytics", ["11 tables, 559 rows", "13 s"], 308), ("Neon notification", ["added D-184", "no restore run yet"], 416),
           ("Neon ai", ["added D-184", "no restore run yet"], 524))
    for i, (t, sb, y) in enumerate(sbs):
        c.n(f"sb{i}", 1625, y, "postgresql", t, sb, size=52, badge=5 if i == 1 else None)
        c.a("rs", f"sb{i}", "req", via=[(1508, yA), (1508, y)])
    c.box("chk", 1250, 482, 420, 92, "First restore run: 0 tables failed", ["row counts equal the manifest", "a second run is idempotent"], color=GREEN)
    c.done("backups")


@fig
def cicd():
    c = SF(760)
    bot = c.legend([
        "Merge to main: the pull-request gate has passed",
        "GitHub Actions presents an OIDC token: this repo only, no stored key",
        "STS returns temporary credentials for ott-github-ci (no apply)",
        "esbuild zip is published as a new Lambda version",
        "The live alias moves to the new version",
        "Smoke check: 200 and 401",
        "If the check fails the alias moves back: one call",
        "Web and admin bundles go to S3; CloudFront is invalidated",
    ], kinds=("req", "fail"), cols=2)
    c.shell(bot, left=("GitHub", 190))
    y0, y1, y2 = 190, 346, 500
    c.n("gh", 100, y1, "github-actions", "GitHub Actions", ["PR gate, then", "deploy on merge"], badge=1)
    c.n("iam", 420, y1, "iam", "ott-github-ci", ["OIDC role,", "temporary credentials"], badge=3)
    c.a("gh", "iam", "req", "OIDC token", badge=2)
    c.n("ver", 740, y0, "lambda", "new version", ["esbuild zip, 14 legs"], badge=4)
    c.n("alias", 1000, y0, "lambda", "live alias", ["moves to the version"], badge=5)
    c.box("smoke", 1260, y0, 200, 70, "smoke check", ["200 and 401"], color=GREEN, badge=6)
    c.a("iam", "ver", "req", via=[(580, y1), (580, y0)])
    c.a("ver", "alias")
    c.a("alias", "smoke")
    c.a("smoke", "alias", "fail", "failure: alias moves back, one call", via=[(1260, 306), (1000, 306)], badge=7, lpos=(1130, 328), bpos=(1176, 288))
    c.n("s3", 740, y2, "s3", "S3 web, admin", ["bundles"], badge=8)
    c.n("cf", 1000, y2, "cloudfront", "CloudFront", ["invalidation"])
    c.a("iam", "s3", "req", via=[(580, y1), (580, y2)])
    c.a("s3", "cf")
    c.box("st", 1330, y2, 250, 108, "Deploy to Dev", ["93 of 100 runs green", "66 s median deploy", "0 long-lived AWS keys"], color=TEAL)
    c.done("cicd")


MODS = [
    ("service", ["lambda", "iam"], "function, role, live alias"),
    ("http-api", ["api-gateway"], "HTTP API, routes, throttling"),
    ("frontend", ["s3", "cloudfront"], "web and admin bundles"),
    ("media", ["s3", "cloudfront"], "media bucket, signed URLs"),
    ("websocket-api", ["api-gateway", "dynamodb"], "WebSocket API, connections"),
    ("event-bus", ["sns", "sqs"], "topic, 7 queues, 7 DLQs"),
    ("scheduled-function", ["eventbridge", "lambda"], "schedule plus function"),
    ("keepalive", ["eventbridge", "lambda"], "pre-warm ping"),
    ("backup", ["s3", "lambda"], "dump to a versioned bucket"),
    ("dr-restore", ["lambda", "s3"], "daily restore into standby"),
    ("replica-bucket", ["s3"], "Sydney replica bucket"),
]


@fig
def terraform():
    c = SF(700)
    bot = c.legend([], kinds=("req",))
    c.kind_names["req"] = "calls or creates"
    c.shell(bot, left=("Terraform", 250), region_frame=False)
    c.group(300, 48, 1700 - 20, bot - 10, "terraform/modules: 11 modules, each creates its AWS resources", stroke=TEAL, dash="7,5", size=16)
    c.box("cfg", 135, 150, 220, 96, "config", ["names, prefix ott-,", "SSM path"], color=GREY)
    c.box("live", 135, 330, 220, 110, "live/dev", ["15 module calls,", "19 resources"], color=AZBLUE)
    c.box("boot", 135, 510, 230, 110, "bootstrap", ["state bucket, OIDC role", "applied once by hand"], color=GREY)
    c.a("cfg", "live", "req", via=None)
    cw, ch, gx, gy = 270, 150, 16, 16
    x0, y0 = 316, 92
    for i, (name, icons, txt) in enumerate(MODS):
        col, row = i % 4, i // 4
        x, y = x0 + col * (cw + gx), y0 + row * (ch + gy)
        c.rect(x, y, x + cw, y + ch, stroke="#90a4ae", fill="#fff", sw=1.8, rx=8)
        c.text(x + 14, y + 28, name, 18, "bold", "start", INK)
        for j, ic in enumerate(icons):
            c.icon(x + 40 + j * 62, y + 74, ic, 48)
        c.text(x + 14, y + 128, txt, 15.5, "normal", "start", "#455a64")
    # stat card (12th cell)
    x, y = x0 + 3 * (cw + gx), y0 + 2 * (ch + gy)
    c.rect(x, y, x + cw, y + ch, stroke=GREEN, fill="#fff", sw=2, rx=8)
    c.text(x + 14, y + 36, "145 resources", 20, "bold", "start", INK)
    c.text(x + 14, y + 68, "17 Lambdas", 17, "normal", "start", INK)
    c.text(x + 14, y + 94, "nodejs22.x, arm64", 17, "normal", "start", INK)
    c.text(x + 14, y + 120, "behind a live alias", 17, "normal", "start", INK)
    c.arrow([(245, 330), (300, 330)], color=INK)
    c.done("terraform")


@fig
def services():
    c = SF(640)
    bot = c.legend([], kinds=("req",))
    c.kind_names["req"] = "owns this store (no cross-service reads)"
    top_b = 290
    c.group(10, 10, 1710, top_b, "AWS Cloud  ·  region ap-southeast-1: 8 services, five databases (one per service that has one)", stroke=INK, icon="aws")
    names = [("identity", "Supabase"), ("notification", "Supabase"), ("ai", "Supabase"), ("chat", "Neon"), ("analytics", "Neon"),
             ("realtime", "DynamoDB"), ("media", "S3"), ("moderation", None)]
    xs = [112 + 213 * i for i in range(8)]
    yL = 130
    for x, (nm, st) in zip(xs, names):
        c.n(nm, x, yL, "lambda", nm, [], size=64, ts=18)
    # data stores
    y2 = 430
    c.rect(10, 340, 1100, 560, stroke="#78909c", dash="6,4", sw=1.8)
    c.text(24, 548, "Outside AWS (rented)", 15.5, "bold", "start", "#78909c")
    c.rect(1118, 340, 1710, 560, stroke=INK, sw=1.8)
    c.text(1132, 548, "AWS Cloud: managed stores", 15.5, "bold", "start", INK)
    c.rect(24, 352, 200, 530, stroke=GREEN, dash="5,4", sw=1.6, rx=6)
    c.text(36, 520, "Supabase", 15.5, "bold", "start", GREEN)
    c.n("st-identity", xs[0], y2, "postgresql", "identity", ["Postgres + Auth"], size=60, ts=16)
    for i, nm in enumerate(("notification", "ai", "chat", "analytics"), start=1):
        x = xs[i]
        c.rect(x - 98, 352, x + 98, 530, stroke=GREEN, dash="5,4", sw=1.6, rx=6)
        c.text(x - 86, 520, "Neon project", 15.5, "bold", "start", GREEN)
        sub = ["added D-184"] if nm in ("notification", "ai") else []
        c.n(f"st-{nm}", x, y2, "postgresql", f"ott-{nm}", sub, size=60, ts=16)
    c.n("st-realtime", xs[5], y2, "dynamodb", "DynamoDB", ["connections"], size=60, ts=16)
    c.n("st-media", xs[6], y2, "s3", "S3 media", ["objects"], size=60, ts=16)
    c.box("st-mod", xs[7], y2, 170, 76, "no database", ["reads events only"], color=SLATE, dash="3,4")
    for nm, st in names:
        c.a(nm, "st-" + nm if nm != "moderation" else "st-mod", "req")
    c.done("services")



@fig
def f_auth():
    c = SF(760)
    bot = c.legend([
        "Landing: Continue with Google, or e-mail and password (D-155)",
        "Google consent, callback to Supabase Auth: an OAuth session",
        "Client ends that session here and asks for a 6-digit code",
        "Supabase Auth e-mails the code to the address",
        "The user types the code",
        "verifyOtp returns the JWT: only this session counts",
        "Every call carries the JWT through CloudFront and API Gateway",
        "identity Lambda verifies the JWT itself; profile + outbox in one tx",
        "Outbox relay publishes ProfileChanged, BlockChanged to SNS",
        "SQS queues: chat and analytics keep a copy",
    ], kinds=("req", "async"), cols=2)
    # panel A
    c.group(10, 10, 830, bot, "Sign-in: the client talks to Supabase only here (D-37)", stroke=GREY, dash="6,4")
    c.n("web", 100, 330, "client", "Web client", ["web, admin"], size=56)
    c.n("goog", 330, 130, "internet", "Google", ["consent screen"], size=56)
    c.n("auth", 700, 330, "postgresql", "Supabase Auth", ["email + password,", "OAuth, 6-digit code"], size=56)
    c.n("mail", 330, 520, "users", "E-mail inbox", ["6-digit code"], size=56)
    c.a("web", "goog", "req", "Continue with Google", via=[(100, 130)], badge=1, lpos=(222, 120))
    c.a("goog", "auth", "req", "consent, then callback", via=[(700, 130)], badge=2, lpos=(520, 122))
    c.arrow([(138, 318), (662, 318)], color=INK)
    c.text(400, 308, "ask for a code (no new account)", 17, "normal", "middle", "#37474f", True, halo=True)
    c.step(250, 296, 3)
    c.arrow([(662, 354), (138, 354)], color=INK)
    c.text(400, 378, "verifyOtp: the JWT session", 17, "normal", "middle", "#37474f", True, halo=True)
    c.step(520, 376, 6)
    c.a("auth", "mail", "async", "e-mail", via=[(700, 520)], badge=4, lpos=(530, 512))
    c.a("mail", "web", "async", "type the code", via=[(100, 520)], badge=5, lpos=(215, 512))
    # panel B
    c.group(850, 10, 960, bot, "Clients", stroke=GREY, dash="6,4")
    c.group(1546, 10, 1710, bot, "Outside AWS (rented)", stroke=SLATE, dash="6,4")
    c.group(974, 10, 1532, bot, "AWS Cloud", stroke=INK, icon="aws")
    c.group(984, 48, 1522, bot - 10, "Region ap-southeast-1", stroke=TEAL, dash="7,5", size=16)
    c.n("web2", 905, 210, "client", "Web client", ["JWT"], size=56)
    c.n("cf", 1070, 210, "cloudfront", "CloudFront", [], size=56)
    c.n("agw", 1250, 210, "api-gateway", "API Gateway", [], size=56)
    c.n("idl", 1440, 210, "lambda", "identity Lambda", ["verifies the JWT"], size=56, badge=8)
    c.n("pg", 1628, 210, "postgresql", "Supabase", ["identity schema"], size=56)
    c.n("rel", 1440, 400, "lambda", "outbox relay", [], size=56)
    c.n("sns", 1250, 400, "sns", "SNS events", ["Profile/Block-", "Changed"], size=56)
    c.n("sqs", 1070, 400, "sqs", "chat + analytics", ["queues"], size=56, badge=10)
    c.a("web2", "cf", "req", badge=7, lpos=(985, 195), bpos=(1015, 160))
    c.a("cf", "agw")
    c.a("agw", "idl")
    c.a("idl", "pg", "req")
    c.a("idl", "rel", "req", "one tx")
    c.a("rel", "sns", "async", badge=9)
    c.a("sns", "sqs", "async")
    c.done("auth")


@fig
def f_send():
    c = SF(660)
    bot = c.legend([
        "POST with a clientMsgId through CloudFront and API Gateway",
        "Rate limit 300 a minute, membership read from chat's own table",
        "Tier-1 check, then INSERT: seq comes from the database",
        "Ack leaves after the one INSERT",
        "MessageSent published after the commit (D-130)",
        "Consumers fan out: realtime, notification, analytics, moderation",
    ], kinds=("req", "async"), cols=2)
    c.shell(bot, left=("Clients", 140), right=("Outside AWS (rented)", 190))
    y1, y2 = 180, 395
    c.n("web", 82, y1, "client", "Web app", ["sender"])
    c.n("cf", 320, y1, "cloudfront", "CloudFront")
    c.n("agw", 540, y1, "api-gateway", "API Gateway", ["HTTP"])
    c.n("chat", 800, y1, "lambda", "chat Lambda", ["sendMessage"], badge=2)
    c.n("neon", 1625, y1, "postgresql", "Neon Postgres", ["messages (seq)", "rate_counters"], badge=3)
    c.a("web", "cf", "req", "POST", badge=1)
    c.a("cf", "agw")
    c.a("agw", "chat")
    c.a("chat", "neon", "req", "INSERT, then ack", badge=4)
    c.n("sns", 800, y2, "sns", "SNS events topic", ["MessageSent"])
    c.n("sqs", 1040, y2, "sqs", "consumer queues", ["+ DLQs"])
    c.n("con", 1280, y2, "lambda", "consumers", ["realtime, notification,", "analytics, moderation"], badge=6)
    c.a("chat", "sns", "async", "after commit", badge=5)
    c.a("sns", "sqs", "async")
    c.a("sqs", "con", "async")
    c.done("send")


@fig
def f_realtime():
    c = SF(760)
    bot = c.legend([
        "Browser opens wss with the token in the URL",
        "chat-ws verifies the JWT and stores a connection row (24 h, heartbeat)",
        "MessageSent reaches the realtime queue",
        "realtime Lambda reads the member sockets from DynamoDB",
        "WebSocket API posts one frame per socket; a 410 deletes the row",
        "After a gap the client calls GET /sync: the safety net",
    ], kinds=("req", "async"), cols=2)
    c.shell(bot, left=("Clients", 140), right=("Outside AWS (rented)", 190))
    y1, y2, y3 = 168, 358, 540
    c.lane(194, y1 - 62, "CONNECT", AZBLUE)
    c.lane(194, y2 - 62, "PUSH", PURPLE)
    c.lane(194, y3 - 62, "GAP", GREEN)
    c.sep(y1 + 98, 190, 1490)
    c.sep(y2 + 92, 190, 1490)
    c.n("b1", 82, y1, "client", "Browser", ["token in the URL"])
    c.n("w1", 420, y1, "api-gateway", "WebSocket API", ["wss"])
    c.n("ws", 740, y1, "lambda", "chat-ws", ["verifies JWT, stores row"], badge=2)
    c.n("ddb", 1100, y1, "dynamodb", "DynamoDB", ["connection rows"])
    c.a("b1", "w1", "req", "wss, ?token=", badge=1)
    c.a("w1", "ws")
    c.a("ws", "ddb")
    c.n("b2", 82, y2, "client", "Browser", ["socket open"])
    c.n("w2", 420, y2, "api-gateway", "WebSocket API", ["PostToConnection"], badge=5)
    c.n("rt", 740, y2, "lambda", "realtime Lambda", ["finds member sockets"])
    c.n("sqs", 1000, y2, "sqs", "realtime queue", ["+ DLQ"])
    c.n("sns", 1240, y2, "sns", "SNS events", ["MessageSent"], badge=3)
    c.a("sns", "sqs", "async")
    c.a("sqs", "rt", "async")
    c.a("rt", "w2", "req", "frame")
    c.a("w2", "b2", "req")
    c.a("rt", "ddb", "req", "lookup", via=[(740, 286), (1100, 286)], both=True, badge=4, lpos=(920, 278), bpos=(1130, 268))
    c.n("b3", 82, y3, "client", "Browser", ["reconnect, backoff"])
    c.n("agw", 420, y3, "api-gateway", "API Gateway", ["HTTP"])
    c.n("chat", 800, y3, "lambda", "chat Lambda", ["GET /sync"], badge=6)
    c.n("neon", 1625, y3, "postgresql", "Neon Postgres", ["messages"])
    c.a("b3", "agw", "req", "GET /sync?since=S")
    c.a("agw", "chat", "req")
    c.a("chat", "neon", "req")
    c.done("realtime")


@fig
def f_receipts():
    c = SF(760)
    bot = c.legend([
        "Recipient device stores the message: PUT /delivered or /read (seq)",
        "chat updates the member cursors: last_delivered_seq, last_read_seq",
        "A frame to the sender's socket via SNS, SQS, realtime Lambda",
        "Typist sends one frame per 3 s; chat-ws relays it, nothing is stored",
        "Heartbeat on the socket keeps lastHeartbeat in DynamoDB (presence)",
    ], kinds=("req", "async"), cols=2)
    c.shell(bot, left=("Clients", 140), right=("Outside AWS (rented)", 190))
    y1, y2, y3 = 168, 356, 540
    c.lane(194, y1 - 62, "RECEIPTS", AZBLUE)
    c.lane(194, y2 - 62, "STATUS BACK TO THE SENDER", PURPLE)
    c.lane(194, y3 - 62, "TYPING AND PRESENCE", GREEN)
    c.sep(y1 + 96, 190, 1490)
    c.sep(y2 + 92, 190, 1490)
    c.n("rec", 82, y1, "client", "Recipient", ["device"])
    c.n("agw", 500, y1, "api-gateway", "API Gateway", ["HTTP"])
    c.n("chat", 960, y1, "lambda", "chat Lambda", ["PUT /delivered, /read"], badge=2)
    c.n("neon", 1625, y1, "postgresql", "Neon Postgres", ["conversation_members:", "two cursors"])
    c.a("rec", "agw", "req", "seq", badge=1)
    c.a("agw", "chat")
    c.a("chat", "neon", "req", "cursor update")
    c.n("snd", 82, y2, "client", "Sender", ["status shown"])
    c.n("wag", 400, y2, "api-gateway", "WebSocket API")
    c.n("rt", 700, y2, "lambda", "realtime Lambda")
    c.n("sqs", 960, y2, "sqs", "realtime queue")
    c.n("sns", 1220, y2, "sns", "SNS events")
    c.a("chat", "sns", "async", via=[(960, 262), (1220, 262)], badge=3, lpos=(1090, 254))
    c.a("sns", "sqs", "async")
    c.a("sqs", "rt", "async")
    c.a("rt", "wag")
    c.a("wag", "snd", "req", "frame")
    c.n("ty", 82, y3, "client", "Typist", ["heartbeat"])
    c.n("w3", 500, y3, "api-gateway", "WebSocket API")
    c.n("cws", 800, y3, "lambda", "chat-ws", ["relays frames"], badge=4)
    c.n("ddb", 1100, y3, "dynamodb", "DynamoDB", ["lastHeartbeat"], badge=5)
    c.a("ty", "w3", "req", "typing: 1 frame per 3 s")
    c.a("w3", "cws")
    c.a("cws", "ddb")
    c.done("receipts")


@fig
def f_media():
    c = SF(760)
    bot = c.legend([
        "Client asks chat for an upload URL: presigned POST, 5 min, size, type, prefix",
        "Browser uploads straight to S3: no Lambda in the byte path",
        "On send, chat calls HeadObject, then stores the message with the key",
        "chat returns a CloudFront signed URL (1 to 2 h)",
        "CloudFront serves the object from S3",
    ], kinds=("req", "async"), cols=2)
    c.kind_names["async"] = "object bytes"
    c.shell(bot, left=("Clients", 140), right=("Outside AWS (rented)", 190))
    y1, y2, y3 = 168, 360, 540
    c.lane(194, y1 - 62, "ASK AND CHECK  \u00b7  JSON ONLY", AZBLUE)
    c.lane(194, y2 - 62, "UPLOAD  \u00b7  DIRECT TO S3", PURPLE)
    c.lane(194, y3 - 62, "VIEW  \u00b7  SIGNED URL", GREEN)
    c.sep(y1 + 98, 190, 1490)
    c.sep(y2 + 92, 190, 1490)
    c.n("web", 82, y1, "client", "Web app")
    c.n("cf", 330, y1, "cloudfront", "CloudFront")
    c.n("agw", 560, y1, "api-gateway", "API Gateway", ["HTTP"])
    c.n("chat", 800, y1, "lambda", "chat Lambda", ["presign, HeadObject"], badge=3)
    c.n("neon", 1625, y1, "postgresql", "Neon Postgres", ["message row:", "key, size, type"])
    c.a("web", "cf", "req", "upload URL?", badge=1)
    c.a("cf", "agw")
    c.a("agw", "chat")
    c.a("chat", "neon", "req", "message")
    c.n("web2", 82, y2, "client", "Browser")
    c.n("s3", 800, y2, "s3", "S3 media bucket", ["private, uploads/<user>/"])
    c.a("web2", "s3", "async", "presigned POST: the file itself", badge=2)
    c.a("chat", "s3", "req", "HeadObject", lpos=(812, 300, "start"))
    c.n("web3", 82, y3, "client", "Browser")
    c.n("cf2", 800, y3, "cloudfront", "CloudFront", ["signed URL, 1 to 2 h"], badge=5)
    c.a("s3", "cf2", "async", via=[(1100, y2), (1100, y3)], lpos=None)
    c.a("cf2", "web3", "async", "signed URL, then the object", badge=4)
    c.done("media")


@fig
def f_calls():
    c = SF(760)
    bot = c.legend([
        "Both browsers ask chat for ice-servers: STUN, and a TURN relay when set",
        "Call frames travel on the open socket: WebSocket API to chat-ws",
        "chat-ws caches call routes in RAM (10 s); DynamoDB holds sockets/claim",
        "chat-ws relays the frame to the other browser; nothing is stored",
        "Audio and video go peer to peer (WebRTC), through no server of ours",
        "The call ends with one system message: POST /calls/log",
    ], kinds=("req", "async"), cols=2)
    c.kind_names["async"] = "peer to peer media"
    c.shell(bot, left=("Clients", 140), right=("Outside AWS", 190))
    c.n("A", 82, 170, "client", "Browser A", ["caller"])
    c.n("B", 82, 470, "client", "Browser B", ["callee"])
    c.a("A", "B", "async", "WebRTC", badge=5, lpos=(96, 322, "start"))
    c.n("wag", 420, 320, "api-gateway", "WebSocket API", ["call frames"], badge=2)
    c.n("cws", 740, 320, "lambda", "chat-ws", ["relays; 10 s route cache"], badge=4)
    c.n("ddb", 1060, 320, "dynamodb", "DynamoDB", ["connections + first-answer"], badge=3)
    c.a("A", "wag", "req", via=[(420, 170)])
    c.a("wag", "cws", both=True)
    c.a("cws", "ddb")
    c.a("wag", "B", "req", via=[(420, 470)])
    c.n("chat", 1060, 540, "lambda", "chat Lambda", ["ice-servers, /calls/log"], badge=1)
    c.n("ssm", 700, 540, "ssm", "Parameter Store", ["TURN key"], size=56)
    c.n("neon", 1330, 540, "postgresql", "Neon", ["call log message"], size=56, badge=6)
    c.a("ssm", "chat", "req", "key at runtime")
    c.a("chat", "neon", "req", "POST /calls/log")
    c.n("turn", 1625, 190, "cloudflare", "Cloudflare TURN", ["relay, when set"], size=56)
    c.n("stun", 1625, 400, "internet", "Public STUN", ["default"], size=56)
    c.a("chat", "turn", "req", "ice-servers", via=[(1060, 470), (1420, 470), (1420, 190)], lpos=(1250, 462))
    c.done("calls")


@fig
def f_sync():
    c = SF(700)
    bot = c.legend([
        "Client sends GET /sync?since=S with its saved cursor",
        "One query: memberships join messages where max(seq, changed_seq) > S",
        "Triggers set changed_seq on retract, edit, reaction, poll, restore",
        "A page of 100 and nextSince come back",
        "Client saves the messages first, the cursor second (IndexedDB)",
    ], kinds=("req",), cols=2)
    c.shell(bot, left=("Device", 140), right=("Outside AWS (rented)", 190))
    y1 = 200
    c.n("cli", 82, y1, "client", "Web app", ["IndexedDB"], badge=5)
    c.n("cf", 330, y1, "cloudfront", "CloudFront")
    c.n("agw", 560, y1, "api-gateway", "API Gateway", ["HTTP"])
    c.n("chat", 820, y1, "lambda", "chat Lambda", ["GET /sync"])
    c.n("neon", 1625, y1, "postgresql", "Neon Postgres", ["messages,", "changed_seq"], badge=2)
    c.a("cli", "cf", "req", "since=S", badge=1)
    c.a("cf", "agw")
    c.a("agw", "chat")
    c.a("chat", "neon", "req", "membership join")
    c.box("trg", 1200, 400, 420, 96, "triggers on messages", ["retract, edit, reaction, poll", "vote/close & restore set changed_seq"], color=TEAL, badge=3)
    c.a("trg", "neon", "req", via=[(1508, 400), (1508, 200)])
    c.a("chat", "cli", "req", "page of 100 + nextSince", via=[(820, 340), (82, 340)], badge=4, lpos=(450, 332))
    c.done("sync")


@fig
def f_analytics():
    c = SF(700)
    bot = c.legend([
        "chat inline + chat/identity outbox relays publish to SNS",
        "The analytics queue (with DLQ) feeds the consumer Lambda",
        "One tx: claim (event_id, handler) + branches (replay safe)",
        "Pre-aggregated rollups: per user, day, conversation, hour",
        "Web statistics and the admin dashboard call the HTTP Lambda",
        "It reads rollup tables only: a lookup, never a scan",
    ], kinds=("req", "async"), cols=2)
    c.shell(bot, left=("Clients", 140), right=("Outside AWS (rented)", 190))
    R = 1508
    y1, y2 = 170, 400
    c.lane(194, y1 - 62, "WRITE SIDE", PURPLE)
    c.lane(194, y2 - 62, "READ SIDE", AZBLUE)
    c.sep(y1 + 120, 190, 1490)
    c.n("out", 330, y1, "lambda", "chat + outbox relays", ["inline + relays"])
    c.n("sns", 600, y1, "sns", "SNS events topic")
    c.n("sqs", 860, y1, "sqs", "analytics queue", ["+ DLQ"])
    c.n("con", 1120, y1, "lambda", "consumer", ["claims (event_id,", "handler)"], badge=3)
    c.n("neon", 1625, 285, "postgresql", "Neon analytics", ["rollup tables:", "user, day, hour"], badge=4)
    c.a("out", "sns", "async", badge=1)
    c.a("sns", "sqs", "async")
    c.a("sqs", "con", "async", badge=2)
    c.a("con", "neon", "req", "ON CONFLICT", via=[(R, y1), (R, 285)])
    c.n("web", 82, y2, "client", "Statistics page", ["admin dashboard"])
    c.n("cf", 330, y2, "cloudfront", "CloudFront")
    c.n("agw", 600, y2, "api-gateway", "API Gateway", ["HTTP"])
    c.n("al", 860, y2, "lambda", "analytics Lambda", ["reads only rollups"], badge=6)
    c.a("web", "cf", "req", badge=5)
    c.a("cf", "agw")
    c.a("agw", "al")
    c.a("al", "neon", "req", "lookup", via=[(R, y2), (R, 285)])
    c.done("analytics")


@fig
def f_saga():
    c = SF(760)
    bot = c.legend([
        "Delete account confirmed in the app",
        "identity, one transaction: anonymise, end contacts, ban sign-in, saga row",
        "AccountDeleted leaves through the identity outbox to SNS",
        "4 queues, 4 erasers: chat, analytics, notification, media each erase their own",
        "Each eraser reports StepReported: done or failed",
        "identity removes auth.users last, when all four are done",
    ], kinds=("req", "async"), cols=2)
    c.shell(bot, left=("Clients", 140), right=("Outside AWS (rented)", 190))
    y1, y2, y3 = 168, 350, 532
    c.n("web", 82, y1, "client", "Web app", ["delete account"])
    c.n("cf", 320, y1, "cloudfront", "CloudFront")
    c.n("agw", 540, y1, "api-gateway", "API Gateway", ["HTTP"])
    c.n("idl", 800, y1, "lambda", "identity Lambda", ["saga row, outbox"], badge=2)
    c.n("sup", 1625, y1, "postgresql", "Supabase", ["profiles, saga row,", "auth.users last"], badge=6)
    c.a("web", "cf", "req", badge=1)
    c.a("cf", "agw")
    c.a("agw", "idl")
    c.a("idl", "sup", "req", "one transaction", via=[(800, 112), (1560, 112), (1560, y1)], lpos=(1180, 104))
    c.n("sns", 800, y2, "sns", "SNS events", ["AccountDeleted"])
    c.n("sqs", 1040, y2, "sqs", "4 eraser queues", ["one per eraser"])
    c.n("er", 1280, y2, "lambda", "4 erasers", ["chat, analytics,", "notification, media"], badge=4)
    c.n("neon", 1625, y2, "postgresql", "Neon projects", ["chat, analytics,", "notification erased"])
    c.n("s3", 1280, y3, "s3", "S3 media", ["objects erased"])
    c.a("idl", "sns", "async", "outbox", badge=3)
    c.a("sns", "sqs", "async")
    c.a("sqs", "er", "async")
    c.a("er", "neon", "req")
    c.a("er", "s3", "req")
    c.a("er", "idl", "async", "StepReported", via=[(1280, 262), (1120, 262), (1120, y1)], badge=5, lpos=(1200, 254))
    c.done("saga")



@fig
def f_ai():
    c = SF(780)
    c.kind_names["fail"] = "error the user sees"
    bot = c.legend([
        "Web client: GET /ai/status; consent dialog once per notice version",
        "Click: POST /ai/translate, /summarize or /ask; the result stays in browser memory",
        "CloudFront and API Gateway route the call to the chat Lambda",
        "chat: membership, message checks, speakers anonymised, text wrapped as data",
        "chat calls ai over HTTP with the service token (18 s timeout)",
        "ai guard: kill switch (SSM, fail closed), then consent for the notice version",
        "Result cache by sha256, 24 h: a hit costs no quota",
        "Atomic quota reservation: $0.05 per user, $2.00 per day, $20 per month",
        "Gemini call: 12 s deadline, one retry; a failure cancels the reservation",
        "Settle in the ledger, write the cache; the answer returns the same way",
    ], kinds=("req", "fail"), cols=2)
    c.shell(bot, left=("Clients", 140), right=("Outside AWS (rented)", 190))
    R = 1508
    y1 = 142
    c.n("web", 82, y1, "client", "Web client", ["AI actions"], badge=1)
    c.n("cf", 290, y1, "cloudfront", "CloudFront", [])
    c.n("agw", 480, y1, "api-gateway", "API Gateway", [])
    c.n("chat", 720, y1, "lambda", "chat Lambda", ["membership, anonymise,", "text wrapped as data"], badge=4)
    c.n("ai", 1010, y1, "lambda", "ai Lambda", ["checks the token"], badge=5)
    c.box("err", 1320, y1, 300, 90, "429 usage limit + reset time", ["503 generic message,", "reservation cancelled"], color=RED, ts=17, ss=16)
    c.a("web", "cf", "req", "POST", badge=2)
    c.a("cf", "agw")
    c.a("agw", "chat", badge=3)
    c.a("chat", "ai", "req", "service token")
    c.a("ai", "err", "fail")
    # guard frame
    gy = 328
    c.rect(214, 244, 1496, 410, stroke=ORANGE, dash="6,4", sw=1.8, rx=8)
    c.text(1486, 268, "ai Lambda: the guard, in code order", 17, "bold", "end", ORANGE)
    xs = [350, 590, 830, 1070, 1310]
    names = [("kill switch + consent", ["SSM, notice 2026-11-15"]), ("cache", ["sha256, 24 h"]), ("reserve quota", ["worst case, atomic"]),
             ("Gemini", ["12 s, one retry"]), ("settle", ["ledger, cache write"])]
    for i, (x, (t, sub)) in enumerate(zip(xs, names)):
        c.box(f"g{i}", x, gy, 218, 78, t, sub, color=ORANGE, badge=6 + i, ts=17.5, ss=16)
    c.a("ai", "g0", "req", via=[(1010, 232), (350, 232)])
    for i in range(4):
        c.a(f"g{i}", f"g{i + 1}", "req")
    c.n("ssm", 350, 520, "ssm", "Parameter Store", ["kill switches, key"], size=52)
    c.a("g0", "ssm", "req")
    c.n("sup", 1625, 300, "postgresql", "Neon ott-ai", ["consent, ledger,", "usage, cache (D-184)"], size=56)
    c.n("gem", 1625, 520, "ai", "Gemini", ["gemini-3.5-flash-lite"], size=56)
    for i in (0, 1, 2, 4):
        c.a(f"g{i}", "sup", "req", via=[(xs[i] + (40 if i == 0 else 0), 462 - i * 0), (R, 462), (R, 300)] if False else [(xs[i], 462), (R, 462), (R, 300)])
    c.a("g3", "gem", "req", via=[(xs[3], 500), (R, 500), (R, 520)])
    c.done("ai")



@fig
def f_eventdriven():
    c = SF(740)
    c.kind_names["req"] = "publish"
    c.kind_names["async"] = "queue delivery"
    bot = c.legend([
        "Outbox relays publish identity and chat events; chat also publishes inline",
        "One SNS topic, 16 event types; PresenceChanged is filtered from 6 queues",
        "One queue and one DLQ per consumer; no mediator",
        "Consumers claim (event_id, handler): at-least-once delivery, newest wins",
        "After 5 deliveries a message waits 14 days in its DLQ; an alarm e-mails a person",
        "A new consumer is one new key in the consumers map",
    ], kinds=("req", "async"), cols=2)
    c.shell(bot, region="Region ap-southeast-1 (Singapore)")
    c.n("p1", 150, 160, "lambda", "identity relay", ["outbox, 1 minute"], size=52)
    c.n("p2", 150, 300, "lambda", "chat relay", ["outbox, on write"], size=52, badge=1)
    c.n("p3", 150, 440, "lambda", "chat Lambda", ["inline: MessageSent"], size=52)
    c.n("sns", 460, 300, "sns", "SNS events topic", ["16 event types"], size=60, badge=2)
    names = ["notification", "chat", "analytics", "identity", "media", "moderation", "realtime"]
    ys = [112 + i * 66 for i in range(7)]
    for i, (nm, y) in enumerate(zip(names, ys)):
        x1, x2 = 760, 1000
        c.icon(x1, y, "sqs", 46)
        c.out.append(f'<rect x="{x1 - 34}" y="{y - 24}" width="32" height="15" rx="3" fill="{RED}"/>')
        c.text(x1 - 18, y - 12.5, "DLQ", 11, "bold", "middle", "#fff")
        c.icon(x2, y, "lambda", 46)
        c.text(x2 + 40, y + 6, nm, 18, "bold", "start", INK)
        c.arrow([(620, y), (x1 - 26, y)], color=PURPLE, dash="9,5")
        c.arrow([(x1 + 26, y), (x2 - 26, y)], color=PURPLE, dash="9,5")
    c.out.append(f'<path d="M 610,300 L 620,300 M 620,{ys[0]} L 620,{ys[-1]}" stroke="{PURPLE}" stroke-width="2.2" stroke-dasharray="9,5" fill="none"/>')
    c.arrow([(494, 300), (612, 300)], color=PURPLE, dash="9,5", head=False)
    c.step(560, 276, 3)
    for k in ("p1", "p2", "p3"):
        yy = c.nodes[k]["y"]
        c.arrow([(c.nodes[k]["x"] + 31, yy), (424 if k == "p2" else 440, 300 if k == "p2" else 300)] if k == "p2" else
                [(c.nodes[k]["x"] + 31, yy), (330, yy), (330, 300), (424, 300)], color=INK)
    c.step(1060, 82, 4)
    c.box("led", 1390, 200, 300, 96, "ledger (event_id, handler)", ["a replay changes nothing", "newest wins"], color=TEAL, ts=17.5, ss=16)
    c.box("dlq", 1390, 340, 300, 96, "DLQ after 5 deliveries", ["kept 14 days,", "alarm e-mails a person"], color=RED, ts=17.5, ss=16, badge=5)
    c.box("new", 1390, 480, 300, 96, "new consumer", ["one new key in the", "consumers map"], color=GREEN, dash="6,4", ts=17.5, ss=16, badge=6)
    c.done("eventdriven")


@fig
def f_serverless():
    c = SF(740)
    bot = c.legend([
        "CloudFront serves the bundles from S3; API calls go to API Gateway",
        "One Lambda per entrypoint: 17 deployed (18 declared)",
        "Events: SNS to 7 SQS queues to 7 consumer Lambdas",
        "WebSocket API holds the sockets; chat-ws and DynamoDB keep the connections",
        "EventBridge schedules relays, keepalive, backup and restore",
        "nodejs22.x on arm64 behind a live alias, no VPC: $0 when idle",
    ], kinds=("req", "async"), cols=2)
    c.shell(bot, left=("Clients", 140), right=("Outside AWS (rented)", 190))
    R = 1508
    y1, y2, y3 = 160, 340, 520
    c.n("web", 82, y1, "client", "Web app", ["browser"])
    c.n("cf", 300, y1, "cloudfront", "CloudFront", [])
    c.n("agw", 540, y1, "api-gateway", "API Gateway", ["HTTP"])
    c.n("http", 800, y1, "lambda", "4 HTTP Lambdas (+1 pending)", ["identity, chat, analytics,", "ai (+ notification D-189)"], badge=2)
    c.n("pg", 1625, y1, "postgresql", "Supabase, Neon", ["rented"], size=56)
    c.a("web", "cf", "req", "HTTPS", badge=1)
    c.a("cf", "agw")
    c.a("agw", "http")
    c.a("http", "pg", "req")
    c.n("s3", 300, y2, "s3", "S3", ["web, admin, media"])
    c.a("cf", "s3", "req")
    c.n("sns", 540, y2, "sns", "SNS events", [])
    c.n("sqs", 800, y2, "sqs", "7 SQS queues", ["+ 7 DLQs"], badge=3)
    c.n("con", 1060, y2, "lambda", "7 consumers", [])
    c.a("http", "sns", "async", via=[(800, 285), (540, 285)])
    c.a("sns", "sqs", "async")
    c.a("sqs", "con", "async")
    c.n("w", 82, y3, "client", "Browser", ["socket"])
    c.n("wag", 300, y3, "api-gateway", "API Gateway", ["WebSocket"], badge=4)
    c.n("cws", 540, y3, "lambda", "chat-ws", [])
    c.n("ddb", 800, y3, "dynamodb", "DynamoDB", ["connections"])
    c.a("w", "wag", "req", "wss")
    c.a("wag", "cws")
    c.a("cws", "ddb")
    c.n("eb", 1060, y3, "eventbridge", "EventBridge", ["schedules"], badge=5)
    c.n("sch", 1300, y3, "lambda", "5 scheduled", ["relays, keepalive,", "backup, restore"])
    c.a("eb", "sch")
    c.box("cfg", 1330, y2, 300, 96, "nodejs22.x, arm64", ["live alias, no VPC", "$0 when idle"], color=GREEN, badge=6)
    c.done("serverless")


@fig
def f_capacity():
    c = SF(740)
    bot = c.legend([
        "Edge throttles are config knobs (WS 50 rps, send 20 rps): raised for $0",
        "Lambda: 1,000 concurrent, about 6,400 active users; scales with load",
        "API Gateway 20,000, SNS 15,000, DynamoDB 34,000 users: managed, scale on demand",
        "Neon chat database, 0.25 CU: 600 to 1,900 active users: the limit",
        "Supabase pooler and Nano: 500 to 2,500 active users",
    ], kinds=("req", "async"), cols=2)
    c.shell(bot, left=("Clients", 140), right=("Outside AWS (rented)", 190))
    R = 1508
    y1, y2 = 160, 380
    c.lane(194, y1 - 62, "SEND", AZBLUE)
    c.lane(194, y2 - 62, "DELIVERY", PURPLE)
    c.sep(y1 + 118, 190, 1490)
    c.n("web", 82, y1, "client", "Web app", ["sender"])
    c.n("cf", 300, y1, "cloudfront", "CloudFront", [])
    c.n("agw", 540, y1, "api-gateway", "API Gateway", [])
    c.n("chat", 800, y1, "lambda", "chat Lambda", [], badge=2)
    c.n("neon", 1625, y1, "postgresql", "Neon chat DB", ["0.25 CU"], badge=4)
    c.a("web", "cf", "req")
    c.a("cf", "agw")
    c.a("agw", "chat", badge=1)
    c.a("chat", "neon", "req", "INSERT")
    c.out.append(f'<rect x="1561" y="{y1 + 92}" width="128" height="28" rx="14" fill="{RED}"/>')
    c.text(1625, y1 + 112, "THE LIMIT", 16, "bold", "middle", "#fff")
    c.n("sns", 1070, y2, "sns", "SNS events", [], badge=3)
    c.n("sqs", 830, y2, "sqs", "realtime queue", [])
    c.n("rt", 590, y2, "lambda", "realtime Lambda", [], badge=2)
    c.n("wag", 350, y2, "api-gateway", "WebSocket API", [])
    c.n("rcv", 82, y2, "client", "Web app", ["receivers"])
    c.n("sup", 1625, y2, "postgresql", "Supabase", ["ledger"], badge=5)
    c.n("ddb", 590, 535, "dynamodb", "DynamoDB", [], badge=3)
    c.a("chat", "sns", "async", "inline publish", via=[(800, 300), (1070, 300)], lpos=(935, 292))
    c.a("sns", "sqs", "async")
    c.a("sqs", "rt", "async")
    c.a("rt", "wag")
    c.a("wag", "rcv", "req", "frame")
    c.a("rt", "ddb", "req", both=True)
    c.a("sqs", "sup", "req", via=[(830, 470), (R, 470), (R, y2)])
    c.done("capacity")



@fig
def f_owner():
    c = SF(740)
    bot = c.legend([
        "identity owns accounts, contacts, friend requests and blocks",
        "ProfileChanged and BlockChanged leave through the identity outbox",
        "chat keeps its own copy of blocks and the admin flag (about a minute old)",
        "chat owns groups, membership, roles, pin and mute",
        "Membership is read from chat's own table, never a copy (D-49)",
    ], kinds=("req", "async"), cols=2)
    c.shell(bot, left=("Clients", 140), right=("Outside AWS (rented)", 190))
    R = 1508
    y1, y2, y3 = 160, 340, 520
    c.lane(194, y1 - 62, "IDENTITY OWNS", AZBLUE)
    c.lane(194, y2 - 62, "EVENTS COPY WHAT CHAT NEEDS", PURPLE)
    c.lane(194, y3 - 62, "CHAT OWNS", GREEN)
    c.sep(y1 + 98, 190, 1490)
    c.sep(y2 + 90, 190, 1490)
    c.n("web", 82, y1, "client", "Web app")
    c.n("cf", 300, y1, "cloudfront", "CloudFront", [])
    c.n("agw", 520, y1, "api-gateway", "API Gateway", [])
    c.n("idl", 780, y1, "lambda", "identity Lambda", ["profiles, contacts,", "friend requests, blocks"], badge=1)
    c.n("sup", 1625, y1, "postgresql", "Supabase", ["schema identity"])
    c.a("web", "cf", "req")
    c.a("cf", "agw")
    c.a("agw", "idl")
    c.a("idl", "sup", "req")
    c.n("sns", 780, y2, "sns", "SNS events", ["ProfileChanged,", "BlockChanged"], badge=2)
    c.n("sqs", 1020, y2, "sqs", "chat queue", ["+ DLQ"])
    c.n("con", 1260, y2, "lambda", "chat consumer", ["newest wins"], badge=3)
    c.n("neon", 1625, 430, "postgresql", "Neon chat", ["groups, membership,", "copies of blocks"])
    c.a("idl", "sns", "async", "outbox", via=[(1000, y1)] if False else None)
    c.a("sns", "sqs", "async")
    c.a("sqs", "con", "async")
    c.a("con", "neon", "req", via=[(R, y2), (R, 430)])
    c.n("web2", 82, y3, "client", "Web app")
    c.n("agw2", 520, y3, "api-gateway", "API Gateway", [])
    c.n("chl", 780, y3, "lambda", "chat Lambda", ["groups, membership,", "roles, pin, mute"], badge=4)
    c.a("web2", "agw2", "req")
    c.a("agw2", "chl")
    c.a("chl", "neon", "req", "own table", via=[(R, y3), (R, 430)], badge=5, lpos=(1130, y3 - 9), bpos=(1130, y3 - 36))
    c.done("owner")



@fig
def f_presence():
    import aws_arch_slide_kit as K
    K.W = 1300
    try:
        c = SF(700)
        bot = c.legend([
            "GET /presence/friends: the initial state",
            "Friends cached ~60 s; blocks, privacy honoured",
            "Online set from DynamoDB, ~15 s per Lambda",
            "chat-ws: first connect, last disconnect (8 s)",
            "SNS, SQS; realtime reads the friends' sockets",
            "Frame to online, eligible friends; re-pull 60 s",
        ], kinds=("req", "async"), cols=2)
        c.shell(bot, left=("Clients", 140), right=("Outside AWS", 170))
        y1, y2, y3 = 150, 320, 480
        c.n("web", 82, y1, "client", "Web app", ["Contacts"])
        c.n("agw", 340, y1, "api-gateway", "API Gateway", [])
        c.n("chat", 600, y1, "lambda", "chat Lambda", ["caches: ~60 s"], badge=2)
        c.n("neon", 1205, y1, "postgresql", "Neon chat", ["friends, blocks,", "privacy"])
        c.a("web", "agw", "req", "GET /presence/friends", badge=1, ls=16)
        c.a("agw", "chat")
        c.a("chat", "neon", "req")
        c.n("ddb", 1030, 400, "dynamodb", "DynamoDB", ["connection rows"], badge=3)
        c.a("chat", "ddb", "req", "online set", via=[(1030, y1)], lpos=(1090, 250, "start"))
        c.n("ba", 82, y2, "client", "Web app", ["connects"])
        c.n("cws", 340, y2, "lambda", "chat-ws", ["8 s debounce"], badge=4)
        c.n("sns", 540, y2, "sns", "SNS", ["PresenceChanged"], size=56)
        c.n("sqs", 720, y2, "sqs", "SQS", [], size=56)
        c.n("rt", 900, y2, "lambda", "realtime", [], badge=5, size=56)
        c.a("ba", "cws", "req", "wss", ls=16)
        c.a("cws", "sns", "async")
        c.a("sns", "sqs", "async")
        c.a("sqs", "rt", "async")
        c.a("rt", "ddb", "req", via=[(960, y2), (960, 400)], both=True)
        c.n("wag", 610, y3, "api-gateway", "WebSocket API", [], size=56)
        c.n("fr", 82, y3, "client", "Friend's app", ["re-pulls 60 s"])
        c.a("rt", "wag", "async", via=[(900, y3)])
        c.a("wag", "fr", "req", "presence frame", badge=6, ls=16)
        return c.done("presence")
    finally:
        K.W = 1720


def main():
    names = sys.argv[1:] or list(FIGS)
    for n in names:
        FIGS[n]()


if __name__ == "__main__":
    main()
