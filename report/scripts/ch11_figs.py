"""Chapter 11 figures, drawn with the servant-thesis kit (scripts/servant_kit/kit.py via _kit11_13.py).

Run:  python3 report/scripts/ch11_figs.py          (needs Google Chrome for the PNG)
Out:  report/figures/fig-ch11-*.png ; grayscale copies in $OTT_GRAY_DIR (default /tmp/ott-fig-gray)
Facts: see report/qa/11-factcheck.md. Cost bars use the estimates in docs/plan/architecture-vision.md section 11 and
docs/decisions.md D-02 (modelled, not invoiced).
"""
from __future__ import annotations

import math
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from _kit11_13 import Fig, KIND, STYLE  # noqa: E402


def fig_layers():
    c = Fig(1000, 900)
    c.title("The seven security layers", "a request meets them in this order; six are built, one is a documented gap (D-43, D-100)")
    rows = [
        ("1  CloudFront entry", "one public front door for the web app; the WebSocket endpoint is reached directly", "managed", "CONFIG"),
        ("2  origin-verify header", "API Gateway refuses a caller that skipped CloudFront (D-99)", "service", "CODE"),
        ("3  JWT verification", "signature, issuer and expiry on every route but sign-up and sign-in", "service", "CODE"),
        ("4  authorisation", "membership, owner, admin list and block checks inside the use case", "service", "CODE"),
        ("5  input validation", "request schema at the handler; presigned-POST limits on uploads", "service", "CODE"),
        ("6  IAM role per function", "logs plus only what that service needs (terraform/modules/service)", "managed", "CONFIG"),
        ("7  narrow Postgres roles", "not built: one login for all schemas since D-100", "gap", "GAP"),
    ]
    y = 140
    for i, (t, d, k, tg) in enumerate(rows):
        c.card(500, y, 800, 62, t, [d], k, tag_text=tg)
        if i < len(rows) - 1:
            c.arrow("path", [(500, y + 31), (500, y + 53)])
        y += 84
    end = c.legend2(y - 8, [("service", "code we wrote", "CODE"), ("managed", "AWS setting in Terraform", "CONFIG"), ("gap", "gap, not built", "GAP")],
                    [("path", "the request passes through the next layer")],
                    "layers 1 to 6 hold; layer 7 is a convention kept by review and by the five lint rules.")
    c.H = end + 30
    c.out_png("fig-ch11-layers.png")


def fig_trust():
    c = Fig(1000, 700)
    c.title("Who checks what, hop by hop", "three paths through the system; the token in a WebSocket URL and the shared service token are the weak spots")
    xs = [105, 305, 505, 705, 895]
    W, Hh = 150, 66
    # lane 1
    c.text(44, 112, "HTTP path", 18, "bold", "start", "#455a64")
    lane1 = [("client", [], "client", "BROWSER"), ("CloudFront", [], "managed", "CONFIG"), ("API Gateway", ["HTTP API"], "managed", "CONFIG"), ("Lambda", ["handler"], "service", "CODE"), ("database", [], "store", "STORE")]
    notes1 = ["bearer token in\nthe header", "adds the origin-\nverify header", "routes by path,\nno authorizer", "checks header, token,\ninput, use case", "TLS, one login\nfor all schemas"]
    for x, (t, l, k, tg), nt in zip(xs, lane1, notes1):
        c.card(x, 175, W, Hh, t, l, k, tag_text=tg)
        for j, ln in enumerate(nt.split("\n")):
            c.note(x, 235 + 20 * j, ln, 15.5)
    for a, b in zip(xs[:-1], xs[1:]):
        c.arrow("path", [(a + W / 2 + 2, 175), (b - W / 2 - 2, 175)])
    # lane 2
    c.text(44, 322, "WebSocket path (live delivery)", 18, "bold", "start", "#455a64")
    lane2 = [(xs[0], "client", [], "client", "BROWSER"), (xs[2], "API Gateway", ["WebSocket"], "managed", "CONFIG"), (xs[3] + 70, "chat-ws", ["$connect"], "service", "CODE")]
    for x, t, l, k, tg in lane2:
        c.card(x, 385, W, Hh, t, l, k, tag_text=tg)
    c.arrow("path", [(xs[0] + 77, 385), (xs[2] - 77, 385)])
    c.arrow("path", [(xs[2] + 77, 385), (xs[3] + 70 - 77, 385)])
    c.note(xs[1] + 10, 430, "directly, not through CloudFront", 15.5)
    c.note(xs[3] + 70, 440, "verifies the JWT taken from", 15.5)
    c.note(xs[3] + 70, 460, "the query string ?token=", 15.5)
    # lane 3
    c.text(44, 520, "service-to-service call (D-115)", 18, "bold", "start", "#455a64")
    lane3 = [(xs[0], "moderation", ["consumer"], "service", "CODE"), (xs[2], "CloudFront", [], "managed", "CONFIG"), (xs[3] + 70, "chat", ["handler"], "service", "CODE")]
    for x, t, l, k, tg in lane3:
        c.card(x, 585, W, Hh, t, l, k, tag_text=tg)
    c.arrow("learn", [(xs[0] + 77, 585), (xs[2] - 77, 585)])
    c.arrow("learn", [(xs[2] + 77, 585), (xs[3] + 70 - 77, 585)])
    c.note(xs[1] + 10, 630, "header X-Ott-Service-Token", 15.5)
    c.note(xs[3] + 70, 640, "checks the service token", 15.5)
    end = c.legend2(690, [("client", "browser", "BROWSER"), ("managed", "AWS setting", "CONFIG"), ("service", "code we wrote", "CODE"), ("store", "database", "STORE")],
                    [("path", "request carrying the user's token"), ("learn", "request carrying the service token")],
                    "every hop checks something, but two secrets travel in places they should not (a URL, a shared value).")
    c.H = end + 30
    c.out_png("fig-ch11-trust-path.png")


def fig_secrets():
    c = Fig(1000, 700)
    c.title("Where a secret lives and who reads it", "SSM holds the value; Terraform copies it to three places at apply time (vision finding F5)")
    c.card(150, 150, 220, 70, "admin profile", ["scripts/put-secrets.sh"], "client", tag_text="HUMAN")
    c.card(500, 150, 240, 80, "SSM Parameter Store", ["/ott-chat/dev/*", "SecureString"], "managed", tag_text="CONFIG")
    c.card(850, 150, 220, 70, "terraform apply", ["admin, by hand"], "service", tag_text="IaC")
    c.arrow("path", [(262, 150), (378, 150)], "writes", 320, 138)
    c.arrow("path", [(622, 150), (738, 150)], "reads", 680, 138)
    c.card(250, 340, 360, 90, "direct readers", ["ai function at cold start", "CI role, read-only"], "managed", tag_text="CONFIG")
    c.arrow("path", [(520, 196), (330, 288)], "reads", 460, 250)
    for x, t, ls, k, tg, w in ((470, "Lambda environment", ["variables per function"], "managed", "CONFIG", 220),
                               (710, "CloudFront", ["origin custom header"], "managed", "CONFIG", 200),
                               (905, "Terraform state", ["S3, private"], "store", "STORE", 170)):
        c.card(x, 490, w, 86, t, ls, k, tag_text=tg)
    c.arrow("supply", [(800, 192), (500, 445)])
    c.arrow("supply", [(850, 192), (730, 445)])
    c.arrow("supply", [(890, 192), (900, 440)])
    c.note(780, 330, "copies made at apply time", 16)
    end = c.legend2(590, [("client", "person", "HUMAN"), ("managed", "AWS setting", "CONFIG"), ("service", "tool or code", "IaC"), ("store", "data at rest", "STORE")],
                    [("path", "the value is written or read"), ("supply", "copy made at apply time")],
                    "SSM is the source, but the copies in function settings and in state are why a leak of either is a leak of the secret.")
    c.H = end + 30
    c.out_png("fig-ch11-secrets.png")


def fig_iam():
    c = Fig(1000, 1000)
    c.title("Permissions held by each function role", "a chip means the role holds that permission; no chip means it has none (Terraform modules and live/dev)")
    cols = ["own logs", "SNS publish", "Dynamo + sockets", "SSM read", "SQS read", "S3 prefixes", "invoke relay"]
    cx = [340, 440, 540, 640, 740, 840, 940]
    for x, t in zip(cx, cols):
        for j, w in enumerate(t.replace(" ", "\n").split("\n")):
            c.text(x, 104 + 18 * j, w, 14.5, "bold")
    rows = [
        ("identity, analytics (HTTP)", [0]),
        ("chat (HTTP)", [0, 1, 2, 6]),
        ("ai (ai-* keys)", [0, 3]),
        ("chat-ws (WebSocket)", [0, 2]),
        ("realtime consumer", [0, 2, 4]),
        ("notification, analytics consumers", [0, 1, 4]),
        ("chat consumer", [0, 1, 2, 4]),
        ("media consumer (user prefixes)", [0, 1, 4, 5]),
        ("identity, moderation consumers", [0, 4]),
        ("outbox relays (identity, chat)", [0, 1]),
        ("backup (db URLs, bucket)", [0, 3, 5]),
    ]
    y = 190
    for name, have in rows:
        c.card(150, y, 250, 44, name, [], "service", tag=False, ts=14.5)
        for j in have:
            c.card(cx[j], y, 76, 34, "yes", [], "managed", tag=False, ts=14)
        y += 54
    c.text(44, y + 4, "CI role (GitHub OIDC): update code of ott-* functions, put objects in the web buckets, invalidate CloudFront,", 16, anchor="start")
    c.text(44, y + 28, "read SSM under /ott-chat/*, use the state bucket. It cannot run terraform apply (D-70).", 16, anchor="start")
    c.text(44, y + 52, "Roles of the deletion consumers and of backup are defined in code; apply status not verified.", 16, anchor="start")
    end = c.legend2(y + 96, [("service", "function role", "ROLE"), ("managed", "permission granted", "GRANT")],
                    [],
                    "least privilege holds per function: a service that does not publish events cannot reach the topic.")
    c.H = end + 30
    c.out_png("fig-ch11-iam.png")


def fig_cost():
    c = Fig(1000, 700)
    c.title("Estimated monthly cost, today and in the plans", "US dollars per month on a log scale; estimates from our own notes, not an invoice")
    x0, x1 = 400, 940
    lo, hi = math.log10(0.05), math.log10(300)

    def X(v):
        return x0 + (math.log10(v) - lo) / (hi - lo) * (x1 - x0)

    c.line([(x0, 120), (x0, 470)], "path")
    for v in (0.1, 1, 10, 100):
        c.line([(X(v), 470), (X(v), 478)], "path")
        c.text(X(v), 500, f"{v:g}", 16)
        c.out.append(f'<line x1="{X(v)}" y1="120" x2="{X(v)}" y2="470" stroke="#cfd8dc" stroke-width="1" stroke-dasharray="2,5"/>')
    c.text((x0 + x1) / 2, 526, "dollars per month (log scale)", 16, color="#37474f")
    bars = [("today (Chapter 3 stack)", 0.10, 1.00, "service", "NOW", "$0.10 to $1.00"),
            ("vision, cumulative to Stage 1", 3, 5, "gap", "PLAN", "$3 to $5"),
            ("vision, cumulative to Stage 5", 4, 6, "gap", "PLAN", "$4 to $6"),
            ("vision, cumulative with Stage 6 (ECS)", 24, 26, "gap", "PLAN", "$24 to $26"),
            ("D-02: ECS, ALB and Redis, 8 services", 100, 104, "external", "D-02", "about $102")]
    y = 160
    for name, a, b, k, tg, lab in bars:
        kk, _ = KIND[k]
        c.text(x0 - 14, y + 6, name, 16, anchor="end")
        w = max(X(b) - X(a), 8)
        c.frame(kk, X(a), y - 18, w, 36, "square" if w < 90 else None)
        if w > 90:
            c.tag(kk, X(a), y - 18, w, 36, None, tg)
        c.text(X(b) + 12, y + 6, lab, 16, anchor="start")
        y += 62
    end = c.legend2(560, [("service", "deployed, estimate", "NOW"), ("gap", "planned in the vision, not built", "PLAN"), ("external", "rejected alternative", "D-02")],
                    [],
                    "today's stack costs cents to about a dollar; the next real step (ECS) is built only when a measured trigger fires.")
    c.H = end + 30
    c.out_png("fig-ch11-cost.png")


def fig_ai():
    c = Fig(1000, 700)
    c.title("The guard on paid AI calls", "consent and kill switch first, the cache before any cost, then a daily ceiling per user and per system (D-142, D-143)")
    xs = [100, 290, 480, 670, 860]
    spec = [("request", ["translate or", "summarise"], "client", "USER"), ("checks", ["kill switch off?", "consent given?"], "service", "CODE"),
            ("result cache", ["SHA-256 of prompt", "24 h"], "store", "STORE"), ("reserve cost", ["$0.05 user/day", "$2.00 system/day"], "service", "CODE"),
            ("provider call", ["bounded retry,", "1,500 ms cap"], "external", "EXTERNAL")]
    for x, (t, l, k, tg) in zip(xs, spec):
        c.card(x, 190, 160, 104, t, l, k, tag_text=tg, ls=15)
    for a, b in zip(xs[:-1], xs[1:]):
        c.arrow("path", [(a + 82, 190), (b - 82, 190)])
    c.card(860, 410, 160, 84, "ledger", ["settle actual cost"], "store", tag_text="STORE", ls=15)
    c.arrow("path", [(925, 242), (925, 368)])
    outs = [(290, "refuse", ["403 or 503,", "fail closed"]), (480, "return text", ["$0, no quota", "used"]), (670, "refuse", ["429 with", "Retry-After"])]
    for x, t, l in outs:
        c.card(x, 410, 160, 84, t, l, "client", tag_text="RESULT", ls=15)
        c.arrow("learn", [(x + 40, 242), (x + 40, 368)])
    c.note(670, 480, "a reservation expires after 60 s", 15.5)
    c.note(670, 500, "if the Lambda dies", 15.5)
    end = c.legend2(560, [("client", "outcome", "RESULT"), ("service", "code we wrote", "CODE"), ("store", "data at rest", "STORE"), ("external", "outside provider", "EXTERNAL")],
                    [("path", "the call continues"), ("learn", "the call stops here")],
                    "a repeated request costs nothing because the cache is read before any money is reserved.")
    c.H = end + 30
    c.out_png("fig-ch11-ai-guardrails.png")


if __name__ == "__main__":
    for f in (fig_layers, fig_trust, fig_secrets, fig_iam, fig_cost, fig_ai):
        f()
