"""Chapter 9 figures (delivery and infrastructure), drawn with the servant-thesis kit (ott_kit.py).

Canvas 1250 px wide (see ott_kit.F). Re-draw with:  python3 report/scripts/ch09_figs.py [name ...]
(needs Google Chrome; run ch09_extract.py first for the chart). Facts are tied to files on main in report/qa/09-factcheck.md.
"""
from __future__ import annotations

import csv
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from ott_kit import OttCanvas, Seq, artifact, bars, node3d  # noqa: E402

DOT = "·"
W = 1250
DATA = Path(__file__).resolve().parent / "data"


def fig_deployment():
    c = OttCanvas(W, 1500)
    c.title(f"9.1 {DOT} Deployment view of dev (UML deployment notation)",
            "cuboids are nodes, boxes inside are the artifacts deployed on them, lines are communication paths")
    for x, name, art in [(30, "Browser", "web, admin bundles"), (360, "Android phone", "debug APK"), (690, "macOS, iOS", "OttApp (SwiftPM)")]:
        node3d(c, x, 120, 300, 110, name, "device")
        c.box(x + 150, 200, art, [], "client", w=250, h=42, title_size=14)
    for x in (180, 510, 840):
        c.line([(x, 230), (x, 270)], "path")
    c.line([(180, 270), (840, 270)], "path")
    c.line([(175, 270), (175, 400)], "path"); c.label("path", 175, 300, "HTTPS")
    c.line([(455, 270), (455, 400)], "path"); c.label("path", 455, 300, "WSS")
    c.group(20, 330, 880, 960)
    c.text(560, 322, "AWS ap-southeast-1, no VPC", 16, "bold", "start", "#455a64")
    node3d(c, 50, 400, 250, 110, "CloudFront", "2 distributions")
    c.box(175, 480, "chat. and admin. hosts", [], "reuse", w=220, h=40, title_size=13)
    node3d(c, 330, 400, 250, 110, "API Gateway", "HTTP and WebSocket")
    c.box(455, 480, "routes by path", [], "reuse", w=220, h=40, title_size=13)
    node3d(c, 610, 400, 250, 110, "S3", "3 buckets")
    c.box(735, 480, "web, admin, media", [], "reuse", w=220, h=40, title_size=13)
    c.line([(300, 455), (330, 455)], "path")
    node3d(c, 50, 580, 530, 270, "Lambda", "nodejs22.x, arm64, alias live")
    arts = [("4 HTTP", ["identity, chat,", "analytics, ai"]), ("1 WebSocket", ["chat-ws"]),
            ("5 SQS consumers", ["five event handlers"]), ("3 scheduled", ["2 outbox relays,", "keepalive"])]
    for i, (n, d) in enumerate(arts):
        artifact(c, 70 + (i % 2) * 250, 650 + (i // 2) * 100, 230, 92, n, d, "service")
    c.line([(455, 510), (455, 580)], "path")
    node3d(c, 610, 580, 250, 120, "SNS, SQS", "messaging")
    c.box(735, 660, "1 topic, 5 queues", [], "queue", w=220, h=40, title_size=13)
    node3d(c, 610, 740, 250, 120, "DynamoDB, SSM", "managed")
    c.box(735, 820, "connections, secrets", [], "reuse", w=220, h=40, title_size=13)
    c.line([(580, 640), (610, 640)], "path"); c.line([(580, 800), (610, 800)], "path")
    node3d(c, 930, 580, 290, 130, "Supabase", "external")
    c.box(1075, 665, "Auth, Postgres", [], "reuse", w=250, h=40, title_size=13)
    node3d(c, 930, 760, 290, 130, "Neon, 2 projects", "external")
    c.box(1075, 845, "chat, analytics DBs", [], "reuse", w=250, h=40, title_size=13)
    c.line([(580, 720), (900, 720)], "path"); c.line([(900, 640), (900, 800)], "path")
    c.line([(900, 640), (930, 640)], "path"); c.line([(900, 800), (930, 800)], "path")
    c.label("path", 900, 610, "TLS")
    node3d(c, 30, 1030, 380, 190, "Developer machine", "device")
    artifact(c, 45, 1100, 170, 100, "make ci-full", ["pre-push hook"], "rule")
    artifact(c, 225, 1100, 170, 100, "terraform", ["apply, by hand"], "rule")
    node3d(c, 470, 1030, 380, 190, "GitHub Actions runner", "execution environment")
    artifact(c, 485, 1100, 170, 100, "pull-request", ["gate, plan only"], "rule")
    artifact(c, 665, 1100, 170, 100, "deploy-dev", ["migrate, ship,", "smoke"], "rule")
    c.line([(220, 1030), (220, 960)], "supply"); c.label("supply", 220, 995, "terraform apply")
    c.line([(660, 1030), (660, 960)], "supply"); c.label("supply", 660, 995, "code, bundles (OIDC role)")
    c.legend(1270, "Take-away: one environment and two delivery paths, Terraform by hand and code and bundles by CI; the databases are outside AWS.",
             kinds=[("client", "Client artifact"), ("reuse", "Managed service"), ("service", "Our Lambda code"),
                    ("queue", "Topic, queue"), ("rule", "Script, workflow")],
             arrows=[("path", "communication path"), ("supply", "delivery (deploys onto)")])
    c.done("fig-ch09-deployment.png")


def fig_oidc():
    c = Seq(W, 1300, [
        ("job", "Actions job", "rule"), ("gh", "GitHub OIDC", "reuse"), ("sts", "AWS STS", "reuse"),
        ("role", "ott-github-ci", "rule"), ("aws", "AWS services", "reuse")], head_w=190, head_h=64)
    c.title(f"9.2 {DOT} CI reaches AWS without a stored key (D-78)",
            "a short-lived token says which repository calls; the role allows shipping code and nothing else")
    c.msg("job", "gh", "request an ID token")
    c.msg("gh", "job", "JWT: aud sts, sub = repository", "reply")
    c.msg("job", "sts", "AssumeRoleWithWebIdentity")
    c.msg("sts", "role", "trust: aud and repository")
    c.msg("sts", "job", "temporary credentials", "reply")
    c.mark("allowed by the role policy")
    c.msg("job", "aws", "lambda: update, publish, alias on ott-*")
    c.msg("job", "aws", "s3: web and admin buckets only")
    c.msg("job", "aws", "cloudfront invalidation; ssm read")
    c.mark("not in the policy, so refused")
    c.msg("job", "aws", "create or destroy infrastructure")
    c.msg("aws", "job", "AccessDenied", "reply")
    c.finish("Take-away: the role can ship code to ott-* functions and nothing else; creating or deleting infrastructure is not in its policy.",
             kinds=[("rule", "CI job, role"), ("reuse", "Managed service")],
             arrows=[("path", "call"), ("reply", "reply")])
    c.done("fig-ch09-oidc.png")


def fig_pipeline():
    c = OttCanvas(W, 1400)
    c.title(f"9.3 {DOT} From commit to a running function, and back",
            "two workflows and one script; a failed smoke test or an error alarm moves the alias back")
    c.band(95, 225, "Developer")
    c.band(240, 440, "Check Pull Request (on a pull request to main)")
    c.band(455, 615, "Deploy to Dev (on push to main)")
    c.box(150, 170, "Commit", ["cites an FR id"], "human", w=210, h=80)
    c.box(480, 170, "pre-push hook", ["lint + unit tests"], "rule", w=270, h=80)
    c.box(830, 170, "Pull request", ["review, merge"], "human", w=210, h=80)
    c.edge("path", [(255, 170), (345, 170)]); c.edge("path", [(615, 170), (725, 170)])
    xs = [155, 440, 725, 1010]
    for x, (t, ls) in zip(xs, [("changes", ["paths-filter"]), ("gate", ["lint, 5 arch rules,", "unit, integration"]),
                                ("supply chain", ["audit, gitleaks,", "file guard"]), ("terraform plan", ["read only"])]):
        c.box(x, 375, t, ls, "rule", w=240, h=100)
    c.line([(830, 210), (830, 300)], "path")
    c.line([(155, 300), (1010, 300)], "path")
    for x in (155, 725, 1010):
        c.edge("path", [(x, 300), (x, 325)])
    c.edge("path", [(275, 375), (320, 375)])
    xd = [125, 345, 565, 785, 1005]
    for x, (t, ls) in zip(xd, [("changes", ["which of 12 legs"]), ("migrate", ["DB first"]), ("services", ["12 legs"]), ("web, admin", ["S3 sync"]),
                                ("smoke", ["/ 200, /api 401"])]):
        c.box(x, 545, t, ls, "rule", w=195, h=90)
    for a_, b_ in zip(xd, xd[1:]):
        c.edge("path", [(a_ + 98, 545), (b_ - 98, 545)])
    c.group(20, 650, 1230, 1215, "deploy-service.sh, one function")
    xs2 = [130, 340, 550, 760, 970]
    for x, (t, ls) in zip(xs2, [("1 bundle", ["esbuild, upload,", "publish a version"]), ("2 move alias", ["live to the new one,", "remember the old"]),
                                ("3 smoke test", ["through CloudFront", "and API Gateway"]), ("4 watch alarm", ["Errors, 10 min"]),
                                ("Done", ["live = new"])]):
        c.box(x, 750, t, ls, "rule", w=185, h=96)
    for a_, b_ in zip(xs2, xs2[1:]):
        c.edge("path", [(a_ + 93, 750), (b_ - 93, 750)])
    c.box(130, 930, "Failure here", ["alias untouched"], "planned", w=185, h=90)
    c.edge("learn", [(130, 798), (130, 885)])
    c.box(550, 1060, "Rollback", ["alias back to the", "previous version"], "rule", w=260, h=96)
    c.edge("learn", [(550, 798), (550, 1012)], "smoke failed", 640, 910)
    c.edge("learn", [(970, 798), (970, 1045), (680, 1045)], "alarm fired", 1080, 930)
    c.box(1010, 1125, "By hand", ["aws lambda", "update-alias"], "human", w=210, h=96)
    c.edge("supply", [(905, 1090), (680, 1090)], "same call", 790, 1080)
    c.note(500, 1190, "A migration that ran is not undone by a rollback; the fix is a new migration (D-93).")
    c.legend(1245, "Take-away: a deploy is a version plus an alias move, so undoing it takes one call; undoing a migration takes a new one.",
             kinds=[("rule", "Job, script step"), ("human", "Person"), ("planned", "What a failure leaves")],
             arrows=[("path", "next step"), ("supply", "alternative route"), ("learn", "failure path")])
    c.done("fig-ch09-pipeline.png")


def fig_cadence():
    rows = list(csv.DictReader(open(DATA / "ch09-weekly.csv")))
    cats = [r["week_start"][5:] for r in rows]
    iv = lambda k: [int(r[k]) for r in rows]
    c = OttCanvas(W, 1000)
    c.title(f"9.4 {DOT} Delivery rhythm by calendar week",
            "weeks start on Monday 2026-09-21; commits by author date, pull requests by merge date, from git and GitHub")
    bars(c, 130, 170, 1060, 250, cats, [("commits on main", iv("commits"), 1), ("pull requests merged", iv("merged_prs"), 2)],
         230, [0, 100, 200], "per week")
    c.note(660, 480, "No commit in the weeks of 5 and 12 October; tags v1 to v8 were made on 25 to 27 September.")
    bars(c, 130, 620, 1060, 250, cats, [("deploy ok", iv("deploy_success"), 1), ("deploy failed", iv("deploy_failure"), 3),
                                      ("PR check ok", iv("pr_check_success"), 2), ("PR check failed", iv("pr_check_failure"), 4)],
         50, [0, 10, 20, 30, 40, 50], "Actions runs")
    c.note(660, 930, "421 runs never started before 21 October (billing); the first that started is on 27 October.")
    c.arrow_legend(960, [], "Take-away: releases are real but bursty; regular deploys through Actions exist only from the end of October.")
    c.done("fig-ch09-cadence.png")


FUNCS = {"deployment": fig_deployment, "oidc": fig_oidc, "pipeline": fig_pipeline, "cadence": fig_cadence}

if __name__ == "__main__":
    for name in (sys.argv[1:] or FUNCS):
        FUNCS[name]()
