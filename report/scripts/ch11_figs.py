"""Chapter 11 figures. Re-draw with:  ~/Triton/.venv/bin/python report/scripts/ch11_figs.py

Every fact drawn here is from the repository (paths in the chapter text and in report/qa/11-factcheck.md).
Cost bars use the estimates in docs/plan/architecture-vision.md section 11 and docs/decisions.md D-02; they are
modelled, not billed amounts.
"""
from __future__ import annotations

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from _figs_11_13 import *  # noqa: E402,F401,F403


# ---- 1. the seven layers of D-43, with what is actually built -------------------------------------------------------
def fig_layers():
    fig, ax = canvas(6.8, 4.8, 100, 70)
    label(ax, 16, 67, "layer (D-43)", fs=7.2, color=NOTE)
    label(ax, 56, 67, "what it stops, and where it lives", fs=7.2, color=NOTE)
    label(ax, 90, 67, "state", fs=7.2, color=NOTE)
    rows = [
        ("1  CloudFront entry", "one public front door for the web app and /api/v1\n(terraform/modules/frontend)", "in place;\nWebSocket direct", CREAM, "-"),
        ("2  origin-verify header", "an API Gateway URL refuses a caller that skipped CloudFront\n(D-99, platform/src/http/origin.ts)", "in place", CREAM, "-"),
        ("3  JWT verification", "signature, issuer, expiry on every route but sign-up and sign-in\n(platform/src/jwt.ts)", "in place", CREAM, "-"),
        ("4  authorisation", "membership, owner, admin list and block checks in the use case\n(D-49, D-125)", "in place", CREAM, "-"),
        ("5  input validation", "request schema at the handler; presigned POST limits on uploads\n(D-17)", "in place", CREAM, "-"),
        ("6  IAM role per function", "logs plus only what that service needs\n(terraform/modules/service)", "in place", CREAM, "-"),
        ("7  narrow Postgres roles", "one login for all schemas since D-100;\nvision Stage 3 S3 would add roles", "not built", WHITE, "--"),
    ]
    y = 58
    for name, what, state, fc, ls in rows:
        box(ax, 1, y, 29, 6.6, name, fc=GREY, fs=6.9, bold=True)
        box(ax, 33, y, 48, 6.6, what, fc=WHITE, fs=5.9)
        box(ax, 83, y, 16, 6.6, state, fc=fc, fs=6.3, ls=ls)
        if y > 12:
            arrow(ax, 15.5, y - 0.4, 15.5, y - 1.7)
        y -= 8.4
    note(ax, 50, 1.2, "Layers 1 to 6 hold at the time of writing; layer 7 is a convention kept by review and by the five architecture lint rules.", fs=6.3)
    save(fig, "fig-ch11-layers.png")


# ---- 2. one request, hop by hop: who checks what ----------------------------------------------------------------------
def fig_trust_path():
    fig, ax = canvas(6.8, 4.9, 100, 74)
    label(ax, 1, 71, "HTTP path", fs=7.4, ha="left", bold=True)
    hops = [("client", "bearer token in\nthe Authorization\nheader", 1), ("CloudFront", "adds the\norigin-verify\nheader", 21), ("API Gateway\nHTTP API", "routes by path;\nno authorizer", 41),
            ("Lambda\nhandler", "origin header, JWT,\nvalidation, use case", 61), ("database", "TLS,\none login", 81)]
    for name, what, x in hops:
        box(ax, x, 54, 17, 11, name, fc=GREY, fs=7.2, bold=True)
        note(ax, x + 8.5, 48.5, what, fs=6.3)
    for x in (18.5, 38.5, 58.5, 78.5):
        arrow(ax, x, 59.5, x + 2.5, 59.5)
    label(ax, 1, 40, "WebSocket path (live delivery)", fs=7.4, ha="left", bold=True)
    box(ax, 1, 25, 17, 10, "client", fc=GREY, fs=7.2, bold=True)
    box(ax, 31, 25, 20, 10, "API Gateway\nWebSocket", fc=GREY, fs=7.2, bold=True)
    box(ax, 63, 25, 17, 10, "chat-ws\n$connect", fc=GREY, fs=7.2, bold=True)
    arrow(ax, 18.5, 30, 30.5, 30)
    arrow(ax, 51.5, 30, 62.5, 30)
    note(ax, 24.5, 37, "directly, not through CloudFront", fs=6.3)
    note(ax, 71.5, 21.5, "verifies the JWT from\nthe query string ?token=", fs=6.3)
    label(ax, 1, 14.5, "service call (D-115)", fs=7.4, ha="left", bold=True)
    box(ax, 1, 1, 17, 9, "moderation\nconsumer", fc=CREAM, fs=7.0, bold=True)
    box(ax, 31, 1, 20, 9, "CloudFront", fc=GREY, fs=7.2, bold=True)
    box(ax, 63, 1, 17, 9, "chat handler", fc=GREY, fs=7.0, bold=True)
    arrow(ax, 18.5, 5.5, 30.5, 5.5, ls="--")
    arrow(ax, 51.5, 5.5, 62.5, 5.5, ls="--")
    note(ax, 24.5, 12.2, "X-Ott-Service-Token", fs=6.2)
    note(ax, 90, 5.5, "checks the\nservice token,\nnot a bearer", fs=6.2)
    save(fig, "fig-ch11-trust-path.png")


# ---- 3. where a secret lives and who reads it ---------------------------------------------------------------------------
def fig_secrets():
    fig, ax = canvas(6.8, 4.0, 100, 58)
    box(ax, 1, 42, 22, 12, "person with admin\nprofile", fc=GREY, fs=7.2, bold=True)
    box(ax, 33, 42, 26, 12, "SSM Parameter Store\n/ott-chat/dev/*\n(SecureString)", fc=CREAM, fs=7.2, bold=True)
    box(ax, 70, 42, 29, 12, "Terraform apply\n(admin, by hand)", fc=GREY, fs=7.2, bold=True)
    arrow(ax, 23.8, 48, 32.2, 48)
    note(ax, 28, 56.2, "scripts/put-secrets.sh", fs=6.3)
    arrow(ax, 69.2, 48, 59.8, 48)
    note(ax, 64.5, 56.2, "data source, read-only", fs=6.3)
    box(ax, 1, 22, 28, 12, "direct readers:\nai function (cold start),\nCI role (OIDC, read-only)", fc=GREEN, fs=6.7)
    arrow(ax, 38, 41.2, 22, 34.8)
    for x, t, ls in ((36, "Lambda environment\nvariables", "-"), (58, "CloudFront origin\ncustom header", "-"), (80, "Terraform state\n(S3, private)", "--")):
        box(ax, x, 6, 19, 11, t, fc=GREY if ls == "-" else WHITE, fs=6.4, ls=ls)
    arrow(ax, 80, 41.2, 46, 18.2)
    arrow(ax, 84, 41.2, 67, 18.2)
    arrow(ax, 90, 41.2, 90, 18.2, ls="--")
    note(ax, 50, 1.0, "Terraform copies each secret into the places on the bottom row at apply time; Lambdas get them as environment variables (vision F5).", fs=6.2)
    save(fig, "fig-ch11-secrets.png")


# ---- 4. IAM fences as a matrix ---------------------------------------------------------------------------------------------
def fig_iam():
    fig, ax = canvas(6.8, 4.6, 100, 68)
    cols = ["logs\n(own group)", "SNS publish\n(event topic)", "DynamoDB +\nexecute-api", "SSM read\nai-*", "SQS read\n(own queue)"]
    rows = [
        ("identity, analytics (HTTP)", [1, 0, 0, 0, 0]),
        ("chat (HTTP)", [1, 1, 1, 0, 0]),
        ("ai", [1, 0, 0, 1, 0]),
        ("chat-ws (WebSocket)", [1, 0, 1, 0, 0]),
        ("realtime consumer", [1, 0, 1, 0, 1]),
        ("notification, moderation,\nanalytics, chat consumers", [1, 0, 0, 0, 1]),
    ]
    x0, cw, y0, rh = 31, 13.6, 50, 7.6
    for j, c in enumerate(cols):
        label(ax, x0 + cw * j + cw / 2, 60, c, fs=6.6)
    for i, (name, vals) in enumerate(rows):
        y = y0 - i * rh
        box(ax, 1, y, 28, rh - 1.4, name, fc=GREY, fs=6.7, bold=True)
        for j, v in enumerate(vals):
            box(ax, x0 + cw * j + 0.6, y, cw - 1.2, rh - 1.4, "granted" if v else "no", fc=CREAM if v else WHITE, fs=6.4, ls="-" if v else "--", bold=bool(v))
    label(ax, 1, 4.6, "CI role (GitHub OIDC): update code of ott-* functions, put objects in the two web buckets, invalidate CloudFront,\nread SSM under /ott-chat/*, read and write the state bucket. It cannot run terraform apply (D-70).", fs=6.5, ha="left")
    note(ax, 50, -0.8, "From terraform/modules/service, event-bus.tf, websocket.tf and bootstrap/oidc.tf. Consumers also get their SQS grants from the event-bus module.", fs=6.2)
    save(fig, "fig-ch11-iam.png")


# ---- 5. monthly cost, as modelled (not invoiced) ------------------------------------------------------------------------
def fig_cost():
    fig, ax = plt.subplots(figsize=(6.8, 3.2))
    # (label, low, high, hatch) in USD per month, from architecture-vision.md section 11 and D-02
    items = [
        ("today (stack of Chapter 3)", 0.10, 1.00, ""),
        ("vision, cumulative to Stage 1 (HA)", 3, 5, "////"),
        ("vision, cumulative to Stage 5 (Operate)", 4, 6, "////"),
        ("vision, cumulative with Stage 6 (ECS)", 24, 26, "////"),
        ("D-02: ECS with ALB and Redis, 8 services", 100, 104, "xxxx"),
    ]
    for i, (name, lo, hi, h) in enumerate(items):
        y = len(items) - 1 - i
        ax.barh(y, hi - lo, left=lo, color="#FFFFFF" if h == "" else "#F2F2F2", edgecolor=INK, hatch=h, lw=1.1, height=0.55)
        txt = "\\$102 (about)" if lo == 100 else f"\\${lo:g} to \\${hi:g}"
        ax.text(hi * 1.25, y, txt, va="center", fontsize=7.4)
    ax.set_xscale("log")
    ax.set_yticks(range(len(items)))
    ax.set_yticklabels([n for n, *_ in reversed(items)], fontsize=7.4)
    ax.set_xlim(0.05, 600)
    ax.set_xticks([0.1, 1, 10, 100])
    ax.set_xticklabels(["0.1", "1", "10", "100"])
    ax.set_xlabel("US dollars per month, log scale (estimates, not an invoice)", fontsize=7.6)
    for sp in ("top", "right"):
        ax.spines[sp].set_visible(False)
    ax.tick_params(axis="x", labelsize=7.4)
    save(fig, "fig-ch11-cost.png")


# ---- 6. AI spend guardrails -------------------------------------------------------------------------------------------------
def fig_ai_guard():
    fig, ax = canvas(6.8, 3.5, 100, 50)
    steps = [
        (1, 30, "request\ntranslate or\nsummarise", GREY),
        (19, 30, "consent for\nthis feature?\nkill switch off?", GREY),
        (37, 30, "result cache\nhit (24 h)", GREEN),
        (55, 30, "reserve cost:\nuser $0.05/day,\nsystem $2.00/day", GREY),
        (73, 30, "provider call,\nbounded retry\n(1,500 ms cap)", GREY),
    ]
    for x, y, t, fc in steps:
        box(ax, x, y, 16.5, 13, t, fc=fc, fs=6.7)
    for x in (17.7, 35.7, 53.7, 71.7):
        arrow(ax, x, 36.5, x + 1.6, 36.5)
    box(ax, 91, 30, 8.5, 13, "settle\nledger", fc=GREY, fs=6.5)
    arrow(ax, 89.7, 36.5, 91, 36.5)
    # exits
    box(ax, 19, 8, 16.5, 11, "refuse: 403 or 503\n(fail closed)", fc=CREAM, fs=6.4)
    arrow(ax, 27, 29.2, 27, 19.6)
    box(ax, 37, 8, 16.5, 11, "return text,\n$0, no quota", fc=CREAM, fs=6.4)
    arrow(ax, 45, 29.2, 45, 19.6)
    box(ax, 55, 8, 16.5, 11, "refuse: 429 with\nRetry-After", fc=CREAM, fs=6.4)
    arrow(ax, 63, 29.2, 63, 19.6)
    box(ax, 73, 8, 16.5, 11, "reservation\nexpires after 60 s\nif the Lambda dies", fc=WHITE, fs=6.2, ls="--")
    arrow(ax, 81, 29.2, 81, 19.6, ls="--")
    note(ax, 50, 2.5, "Order matters: the cache is read before the reservation, so a repeat costs nothing (D-142, D-143).", fs=6.5)
    save(fig, "fig-ch11-ai-guardrails.png")


if __name__ == "__main__":
    for f in (fig_layers, fig_trust_path, fig_secrets, fig_iam, fig_cost, fig_ai_guard):
        f()
