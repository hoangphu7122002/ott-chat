"""Chapter 13 figures (evaluation, limits, future work), servant-thesis kit look.

Run:  python3 report/scripts/ch13_figs.py        Out: report/figures/fig-ch13-*.png
Facts: report/qa/13-factcheck.md. Scorecard rows follow docs/requirements.md (NFR text) and the evidence named in the chapter.
"""
from __future__ import annotations

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from _kit11_13 import Fig, KIND, STYLE  # noqa: E402

CHIP = {"MET": "service", "PARTIAL": "managed", "NOT MET": "gap", "OPEN": "external", "CHANGED": "client"}


def chip(c, x, y, w, h, status):
    k = CHIP[status]
    kk, _ = KIND[k]
    c.frame(kk, x, y, w, h)
    halo = STYLE[kk]["fill"] if STYLE[kk]["pattern"] else None
    c.text(x + w / 2, y + h / 2 + 5, status, 13.5, "bold", halo=halo)


def fig_scorecard():
    rows = [
        ("NFR-1 delivery", "< 200 ms p50", "570 to 600 ms on 2026-11-18, not re-measured", "NOT MET"),
        ("NFR-2 history page", "< 500 ms", "not measured", "OPEN"),
        ("NFR-3 connections", ">= 200", "no load test run", "OPEN"),
        ("NFR-4 order", "always by seq", "order 1 to 5 kept, live and reloaded", "MET"),
        ("NFR-5 idempotency", "replay changes nothing", "integration test; live replay blocked", "MET"),
        ("NFR-6, NFR-7 JWT, TLS", "every API, HTTPS", "401 without token; all HTTPS (QA 11-17)", "MET"),
        ("NFR-8 media URLs", "5 min up, 1 to 2 h view", "set in code; seek at minute 18 untested", "PARTIAL"),
        ("NFR-9 least privilege", "role per function and schema", "IAM yes; Postgres roles no (D-100)", "PARTIAL"),
        ("NFR-10 soft delete", "deleted_at everywhere", "rollup tables lack it (audit 2026-10)", "PARTIAL"),
        ("NFR-11 Unicode", "full, ZWJ emoji", "emoji and diacritics shown after reload", "MET"),
        ("NFR-12 independent deploy", "one function at a time", "deploy-service.sh per function", "MET"),
        ("NFR-13 weekly releases", "one per week", "8 tags in 3 days; 26 runs in 3 weeks", "PARTIAL"),
        ("NFR-14 observability", "JSON logs, traceId, X-Ray", "logs yes; X-Ray not enabled", "PARTIAL"),
        ("NFR-15 DLQ and alarm", "alarm within 5 min", "alarms exist; no notification target", "PARTIAL"),
        ("NFR-16 cost", "$0 per month", "about $0.10 to $1.00 estimated; backups unmeasured", "PARTIAL"),
        ("NFR-17 contract", "/v1/ and oasdiff", "/v1/ yes; oasdiff deferred (D-28)", "PARTIAL"),
        ("NFR-18 native clients", "CORS for packaged apps", "https://localhost only (D-127)", "MET"),
        ("NFR-19 testability", "offline use cases, smoke", "met; smoke missed live delivery", "MET"),
        ("NFR-20 types", "generated from OpenAPI", "shared TypeScript types (D-68)", "CHANGED"),
        ("NFR-21 abuse bound", "limits at $0, no WAF", "two layers in code; edge not verified live", "PARTIAL"),
    ]
    H = 140 + 38 * len(rows)
    c = Fig(1000, H + 330)
    c.title("Characteristics: target against measured", "each row is one requirement of docs/requirements.md; the last column is our judgement from the evidence in the middle")
    xs = (44, 262, 462, 860)
    for x, t in zip(xs, ("requirement", "target", "measured or observed", "state")):
        c.text(x, 112, t, 16, "bold", "start", "#455a64")
    c.line([(40, 122), (960, 122)], "path")
    y = 150
    for name, tgt, got, st in rows:
        c.text(xs[0], y + 5, name, 15, "bold", "start")
        c.text(xs[1], y + 5, tgt, 15, anchor="start")
        c.text(xs[2], y + 5, got, 15, anchor="start")
        chip(c, xs[3] - 6, y - 15, 100, 28, st)
        c.out.append(f'<line x1="40" y1="{y + 19}" x2="960" y2="{y + 19}" stroke="#cfd8dc" stroke-width="1"/>')
        y += 38
    end = c.legend2(y + 20, [("service", "met", "MET"), ("managed", "partly met", "PARTIAL"), ("gap", "not met", "NOT MET"), ("external", "not measured", "OPEN"), ("client", "requirement replaced", "CHANGED")],
                    [],
                    "of 20 rows, 7 are met, 9 partly, 1 not met, 2 not measured and 1 replaced; the one failure is the headline performance target.")
    c.H = end + 30
    c.out_png("fig-ch13-scorecard.png")


def fig_qa():
    c = Fig(1000, 760)
    c.title("What two QA runs found", "dated snapshots of 2026-11-17 (44 rows) and 2026-11-18 (chat re-check); later commits were not re-run")
    parts = [(33, "service", "PASS"), (3, "managed", "PARTIAL"), (4, "gap", "FAIL"), (4, "external", "UNCHECKED")]
    x0, w_total = 44, 900
    x = x0
    c.text(44, 130, "run 1: requirement rows (44)", 17, "bold", "start", "#455a64")
    for n, k, tg in parts:
        w = w_total * n / 44
        kk, _ = KIND[k]
        c.frame(kk, x, 150, w, 56, "square")
        halo = STYLE[kk]["fill"] if STYLE[kk]["pattern"] else None
        c.text(x + w / 2, 186, str(n), 22, "bold", halo=halo)
        c.tag(kk, x, 150, w, 56, "square", tg, center=True)
        x += w
    c.text(44, 270, "defects of run 1 and what became of them", 17, "bold", "start", "#455a64")
    bugs = [("BUG-1", "no live delivery: web bundle built without the WebSocket address", "fixed, d256834", "MET"),
            ("BUG-2", "five fast messages shown as 4, 1, 2, 3, 5", "fixed, 6ff70eb", "MET"),
            ("BUG-3", "first load takes 6 to 10 s (cold start)", "accepted, cost of $0", "PARTIAL"),
            ("BUG-4", "admin console not reachable, URL undocumented", "fixed, 54bb684", "MET"),
            ("BUG-5", "favicon answers 403", "fixed, a4a6b6d", "MET")]
    y = 310
    for b, d, r, st in bugs:
        c.text(44, y + 5, b, 15, "bold", "start")
        c.text(130, y + 5, d, 15, anchor="start")
        c.text(700, y + 5, r, 15, anchor="start")
        c.out.append(f'<line x1="40" y1="{y + 19}" x2="960" y2="{y + 19}" stroke="#cfd8dc" stroke-width="1"/>')
        y += 38
    c.text(44, y + 30, "run 2, after the first fixes", 17, "bold", "start", "#455a64")
    run2 = [("passed", "live delivery 16 of 16, order 1 to 5, no duplicate on resend, contacts, typing, admin data", "MET"),
            ("fixed later", "read receipts, two sockets, presence, typing 5 s: all fixed on main afterwards; not re-run", "PARTIAL"),
            ("blocked", "analytics replay (queues empty); AI translate and summarise (provider 503)", "OPEN"),
            ("not met", "NFR-1: send-to-render p50 570 to 600 ms, max about 1.5 s; not re-measured since", "NOT MET")]
    y += 70
    for k, d, st in run2:
        chip(c, 44, y - 15, 100, 28, st)
        c.text(160, y + 5, d, 15, anchor="start")
        y += 40
    end = c.legend2(y + 6, [("service", "pass or fixed", "MET"), ("managed", "partial or accepted", "PARTIAL"), ("gap", "fail or not met", "FAIL"), ("external", "unchecked or blocked", "OPEN")],
                    [], "the two chat defects of run 1 are fixed on main; the performance target is still unmet and unmeasured since.")
    c.H = end + 30
    c.out_png("fig-ch13-qa.png")


def fig_vision():
    c = Fig(1000, 700)
    c.title("The architecture vision as a ladder", "each stage is a complete system; cost is cumulative per month (docs/plan/architecture-vision.md, estimates)")
    stages = [
        ("0 today", ["deployed system", "about $0.50"], "service", "BUILT"),
        ("0.5 foundation", ["verified deploys,", "baseline, budgets", "about $0.50"], "gap", "PLAN"),
        ("1 HA", ["Cognito + Neon,", "standby region", "$3 to $5"], "gap", "PLAN"),
        ("2 realtime", ["managed pub/sub,", "aims at NFR-1", "$3 to $5"], "gap", "PLAN"),
        ("3 security", ["secrets, roles,", "throttling", "$3 to $5"], "gap", "PLAN"),
        ("4 fault tolerance", ["no lost event,", "restore drill", "$4 to $6"], "gap", "PLAN"),
        ("5 operate", ["SLOs, triggers", "", "$4 to $6"], "gap", "PLAN"),
        ("6 compute", ["ECS Fargate,", "only if triggered", "$24 to $26"], "external", "IF TRIGGERED"),
    ]
    for i, (t, l, k, tg) in enumerate(stages):
        col, row = i % 4, i // 4
        x, y = 140 + col * 240, 200 + row * 200
        c.card(x, y, 200, 130, t, [s for s in l if s], k, tag_text=tg, ls=15)
        if col < 3:
            c.arrow("path", [(x + 102, y), (x + 138, y)])
    c.arrow("path", [(860, 267), (860, 295), (140, 295), (140, 333)])
    c.note(500, 320, "the second row starts after the first row is done", 15)
    end = c.legend2(580, [("service", "built and deployed", "BUILT"), ("gap", "planned, not built", "PLAN"), ("external", "built only on a measured trigger", "IF TRIGGERED")],
                    [("path", "next stage, only after the gate of Stage 0.5")],
                    "only a first slice of backups and the throttling exist, in another form; stopping after any rung leaves a coherent system.")
    c.H = end + 30
    c.out_png("fig-ch13-vision.png")


def fig_triggers():
    c = Fig(1000, 700)
    c.title("ECS only when a measured trigger fires", "Stage 5 reads a month of data; each trigger has an alarm and a written action (architecture-vision.md section 9)")
    c.card(150, 330, 220, 200, "Stage 5 data", ["API p95, cold-start", "share in X-Ray,", "Lambda and API cost,", "Neon connections,", "Neon CU-hours"], "store", tag_text="SLI", ls=15)
    trig = [
        (215, "API p95 over 500 ms and cold starts are the cause", ("Stage 6, or", ["provisioned", "concurrency"]), "external", "STAGE 6"),
        (330, "Lambda and API Gateway cost above a Fargate pair (about $20)", ("Stage 6", []), "external", "STAGE 6"),
        (445, "Neon connections exhausted under Lambda load", ("Stage 6, or", ["higher pooler limits"]), "external", "STAGE 6"),
        (560, "Neon CU-hours above 70 % of the quota", ("paid Neon plan", []), "managed", "ACTION"),
    ]
    for y, t, (at, al), ak, atag in trig:
        c.diamond(480, y, 300, 104, "\n".join(_wrap(t, 24)), 14)
        c.card(840, y, 220, 84, at, al, ak, tag_text=atag, ts=15, ls=14)
        c.arrow("path", [(632, y), (730, y)])
        c.arrow("path", [(262, 330), (300, 330), (300, y), (328, y)])
    end = c.legend2(640, [("store", "measured data", "SLI"), ("external", "move to ECS", "STAGE 6"), ("managed", "other action", "ACTION")],
                    [("path", "when the answer is yes")],
                    "until a trigger fires, the HTTP services stay on Lambda: ECS costs about five times the stack before it.")
    c.H = end + 30
    c.out_png("fig-ch13-triggers.png")


def _wrap(s, n):
    out, cur = [], ""
    for w in s.split():
        if len(cur) + len(w) + 1 > n and cur:
            out.append(cur)
            cur = w
        else:
            cur = (cur + " " + w).strip()
    out.append(cur)
    return out


def fig_cognito():
    c = Fig(1000, 760)
    c.title("Replacing Supabase with Cognito, in seven phases", "docs/plan/cognito-migration.md; C1 to C3 are invisible to users, C4 is the only user-facing switch and is reversible")
    ph = [
        ("C1", ["Cognito pool, JWT", "accepts two issuers"], "gap"),
        ("C2", ["identity code:", "profile on first call,", "account locks"], "gap"),
        ("C3", ["identity data to", "its own Neon project"], "gap"),
        ("C4", ["migrate-user trigger;", "clients switch"], "external"),
        ("C5", ["close the window;", "turn on SRP"], "gap"),
        ("C6", ["multi-Region", "replication"], "gap"),
        ("C7", ["Supabase removed"], "gap"),
    ]
    pos = [(130, 210), (360, 210), (590, 210), (820, 210), (130, 440), (360, 440), (590, 440)]
    for (t, l, k), (x, y) in zip(ph, pos):
        c.card(x, y, 200, 130, t, l, k, tag_text="USER-FACING" if t == "C4" else "PLAN", ls=15)
    for i in (0, 1, 2, 4, 5):
        x, y = pos[i]
        c.arrow("path", [(x + 102, y), (x + 128, y)])
    c.arrow("path", [(820, 277), (820, 330), (130, 330), (130, 373)])
    c.note(780, 510, "both issuers stay trusted until C7,", 15)
    c.note(780, 532, "so C4 can be rolled back", 15)
    end = c.legend2(590, [("gap", "planned phase, not built", "PLAN"), ("external", "the one step users notice", "USER-FACING")],
                    [("path", "next phase; each deploys alone")],
                    "passwords survive because a trigger checks the old hash on first sign-in; leaving Cognito later would not.")
    c.H = end + 30
    c.out_png("fig-ch13-cognito.png")


if __name__ == "__main__":
    fig_scorecard()
    fig_qa()
    fig_vision()
    fig_triggers()
    fig_cognito()
