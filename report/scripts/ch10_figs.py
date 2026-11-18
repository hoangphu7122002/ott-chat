"""Chapter 10 figures (testing and quality), drawn with the servant-thesis kit (ott_kit.py).

Canvas 1250 px wide (see ott_kit.F). Re-draw with:  python3 report/scripts/ch10_figs.py [name ...]   (needs Chrome).
Test counts come from report/scripts/data/ch10-tests.csv (produced by ch10_extract.py); the QA numbers are typed in from the
2026-11-17 QA report and the 2026-11-18 run note (report/qa/qa-run-2026-11-18.md), see qa/10-factcheck.md.
"""
from __future__ import annotations

import csv
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from ott_kit import OttCanvas, hbars, pyramid  # noqa: E402

DOT = "·"
W = 1250
DATA = Path(__file__).resolve().parent / "data"


def fig_pyramid():
    c = OttCanvas(W, 1100)
    c.title("Test surfaces as a pyramid",
            "counts of 2026-11-18 after the refresh: unit tests run, integration and browser tests listed, Swift tests counted; widths not to scale")
    spans = pyramid(c, 300, 120, 640, 210, 560, [("deployed", "7 + hand QA"), ("e2e browser", "95 + 260"),
                                                   ("integration", "432"), ("unit", "3,141")],
                    fills=[("#ffffff", "p-custom"), ("#cfd8dc", "p-ai"), ("#cfd8dc", None), ("#ffffff", None)])
    c.out.append('<rect x="20" y="652" width="560" height="62" fill="#ffffff" stroke="#263238" stroke-width="2.4" stroke-dasharray="2,6"/>')
    c.text(300, 677, "static gates (make lint)", 16, "bold")
    c.text(300, 702, "types, eslint, format, 5 rules", 14.5)
    notes = [("6 smoke scripts, 1 @smoke test", ["shell against the deployed stack;", "one browser test after a release"]),
             ("Playwright, real browser", ["95 default tests; 260 in the evaluator", "suite, on request, local stack"]),
             ("adapters, real services", ["59 files; Postgres and LocalStack;", "needs make dev-up"]),
             ("use cases and kernel", ["3,141 passed, 341 of 343 files load, about 15 s;", "no Docker, no AWS, no network"])]
    for (t, ls), (y0, y1) in zip(notes, spans):
        c.box(905, (y0 + y1) / 2, t, ls, "rule", w=600, h=min(104, y1 - y0 - 6), title_size=16)
    c.box(905, 705, "static gates: rules proved live", ["verify-arch-rules.sh feeds each rule a", "violation and expects a failure"], "rule", w=600, h=104, title_size=16)
    c.box(300, 805, "Swift package (macOS, iOS)", ["413 @Test in 33 files; counted,", "not run for this chapter"], "client", w=560, h=104)
    c.legend(900, "Take-away: the cheap layers are broad and fast; only the thin top layers can catch a wiring defect between deployed parts.",
             kinds=[("rule", "Suite or gate"), ("client", "Counted, not run here")])
    c.done("fig-ch10-pyramid.png")


def fig_units():
    r = [x for x in csv.DictReader(open(DATA / "ch10-tests.csv")) if x["surface"] == "unit" and not x["package"].startswith("TOTAL")]
    r.sort(key=lambda x: -int(x["tests"]))
    data = [(x["package"], int(x["tests"])) for x in r]
    c = OttCanvas(W, 880)
    c.title("Unit tests by package: 3,141 passed",
            "vitest run with vitest.unit.config.ts on 2026-11-18, refreshed main; two files did not load for missing dependencies and add no tests")
    hbars(c, 330, 120, 800, 40, data, 1200, [0, 300, 600, 900, 1200])
    c.arrow_legend(790, [], "Take-away: 63 percent of the tests are in two packages, the web client and chat; kernel has 22 tests and every service imports it.")
    c.done("fig-ch10-units.png")


def fig_gates():
    c = OttCanvas(W, 1000)
    c.title("When each check runs and what it can see",
            "durations: medians of successful GitHub Actions runs, and one local unit run")
    xs = [125, 365, 605, 845, 1085]
    stages = [("pre-push", ["lint + unit"], "unit run about 15 s", "types, rules, fakes", "rule"),
              ("pull request", ["lint, rules, unit,", "integration"], "median 447 s", "real Postgres adapters", "rule"),
              ("deploy to dev", ["migrate, ship,", "front-door check"], "median 66 s", "/ is 200, API is 401", "rule"),
              ("by hand", ["deploy-service.sh:", "smoke + alarm"], "minutes, AWS profile", "socket, stats, moderation", "human"),
              ("manual QA", ["browser, two users"], "hours", "what no script wrote", "human")]
    for x, (n, ls, dur, sees, k) in zip(xs, stages):
        c.box(x, 190, n, ls, k, w=215, h=104, title_size=16)
        c.text(x, 275, dur, 14.5, anchor="middle", color="#455a64", style="italic")
        c.text(x, 305, "sees: " + sees, 13.5, anchor="middle")
    for a, b in zip(xs, xs[1:]):
        c.edge("path", [(a + 109, 190), (b - 109, 190)])
    c.group(20, 350, 1230, 700, "what CI does not do")
    lines = ["the smoke scripts need .env and an AWS profile, so CI runs deploy-service.sh with --no-smoke",
             "and its smoke job only checks that / answers 200 and an unauthenticated /api/v1/me answers 401",
             "in two CI logs read (chat-ws 2026-11-16, ai 2026-11-17) the alarm watch was skipped too:",
             '"no alarm named ott-chat-ws-dev-errors ... watch skipped" (the CI role has no CloudWatch action,',
             "or the alarm is not applied); the automatic rollback is shown to work for a hand deploy only",
             "BUG-1 passed every stage on the left: the @smoke test reloads the page before it reads the message"]
    for i, l in enumerate(lines):
        c.text(44, 410 + i * 40, l, 14.5, "bold" if i == 5 else "normal", "start")
    c.legend(740, "Take-away: the fast checks run on every push; the checks that see deployment wiring run after it, by a person.",
             kinds=[("rule", "Automated stage"), ("human", "Stage with a person")],
             arrows=[("path", "next stage")])
    c.done("fig-ch10-gates.png")


def fig_qa():
    c = OttCanvas(W, 1300)
    c.title("Two QA runs on the deployed dev stack",
            "dated snapshots: 2026-11-17 (44 requirement rows) and 2026-11-18 (same stack after the first fixes); later commits were not re-run")
    c.text(44, 125, "Run of 2026-11-17: outcome per row", 18, "bold", "start", "#455a64")
    segs = [(33, "#ffffff", None), (3, "#cfd8dc", None), (4, "#cfd8dc", "p-ai"), (4, "#ffffff", "p-custom")]
    x, Wb = 50, 1150
    for n, fill, pat in segs:
        w = Wb * n / 44
        c.out.append(f'<rect x="{x}" y="150" width="{w}" height="64" fill="{fill}" stroke="#263238" stroke-width="2.4"/>')
        if pat:
            c.out.append(f'<rect x="{x}" y="150" width="{w}" height="64" fill="url(#{pat})"/>')
        c.text(x + w / 2, 192, str(n), 18, "bold", halo=fill)
        x += w
    c.text(512, 245, "33 pass", 14.5, "bold")
    c.text(1200, 245, "3 partial (grey), 4 fail (hatched), 4 unchecked (dots)", 14.5, anchor="end")
    det = [("partial", "FR-1.6 contacts add and remove not done; FR-3.7 seen-by only after reload;", "FR-6.2, 6.4, 6.6 admin screens not reachable (BUG-4)"),
           ("fail", "FR-3.1 live delivery and FR-4.1 group delivery (BUG-1); FR-3.3 order (BUG-2);", "NFR-1 not measurable (BUG-1)"),
           ("unchecked", "FR-3.4, 3.5 presence and typing; FR-3.8 duplicate-free send;", "FR-6.7 analytics replay; FR-10 AI translate and summarise")]
    for i, (k, l1, l2) in enumerate(det):
        c.text(44, 295 + i * 66, k + ":", 14.5, "bold", "start")
        c.text(170, 295 + i * 66, l1, 14.5, anchor="start")
        c.text(170, 322 + i * 66, l2, 14.5, anchor="start")
    c.text(44, 520, "Run of 2026-11-18 after the fixes (note of the development session, measured)", 18, "bold", "start", "#455a64")
    c.box(625, 650, "Passed", ["realtime 1-to-1 and group with no reload, 16 of 16 messages; order 1 to 5 kept live and after reload;",
                              "the same client_msg_id twice gives one message, also with a dropped ack; contacts add and remove;",
                              "typing indicator after about 0.4 s; admin statistics and moderation show real data"],
          "pass", w=1170, h=150, title_size=17)
    c.box(625, 830, "Gaps of that day (since fixed on main, not re-run)", ["read receipts update only after a reload: ReadFrame is in the socket contract, the server never emits it;",
                                                                        "two WebSockets per web tab; presence right in the API but not shown; typing expires after 5 s, requirement says 3 s"],
          "fail", w=1170, h=130, title_size=17)
    c.box(625, 990, "Blocked", ["FR-6.7 analytics replay: queues empty, idempotency shown by analytics-writer.test.ts;",
                              "FR-10 AI translate and summarise: the provider answered 503"], "blocked", w=1170, h=118, title_size=17)
    c.box(625, 1135, "NFR-1, under 200 ms: NOT MET end to end, not isolated", ["send to render from a client incl. the POST: p50 about 570 to 600 ms, max about 1.5 s;",
                                                                           "includes network and possibly a cold start; server time not isolated"], "fail", w=1170, h=118, title_size=17)
    c.legend_boxes(1255, "Take-away: 33 of 44 rows passed; the live-delivery and ordering failures are fixed and re-checked, the 200 ms target is not met.",
                   kinds=[("pass", "Passed"), ("fail", "Failed, not met"), ("blocked", "Blocked")])
    c.done("fig-ch10-qa.png")


FUNCS = {"pyramid": fig_pyramid, "units": fig_units, "gates": fig_gates, "qa": fig_qa}

if __name__ == "__main__":
    for name in (sys.argv[1:] or FUNCS):
        FUNCS[name]()
