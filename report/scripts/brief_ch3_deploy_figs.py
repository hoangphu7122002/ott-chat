"""Chapter 3 deployment view in the style of an AWS architecture diagram (AWS Architecture Icons).
Run:  cd report/scripts && CHROME=/usr/bin/google-chrome python3 brief_ch3_deploy_figs.py

Facts: terraform/live/dev/*.tf (edge.tf, domain.tf, services.tf, websocket.tf, event-bus.tf, outbox.tf, keepalive.tf,
backup.tf, media.tf, neon.tf, calls.tf, ssm.tf), terraform/bootstrap/oidc.tf, docs/decisions.md D-02, D-37, D-129,
D-141, D-142, D-145, D-151, D-153.
"""
from ott_kit_c123 import Fig
from arch_icons import node, group, label_at


def fig_deployment():
    c = Fig(4, "Deployment view: AWS and the rented providers",
            "what runs where on main: one AWS account and serving region (Sydney holds standby copies only, D-162), four providers outside AWS, CI from GitHub", W=1600)

    # ---- clients
    group(c, 24, 150, 176, 760, "Clients", stroke="#546e7a", dash="6,4")
    node(c, 100, 245, "users", "Users", ["A1 to A4"])
    node(c, 100, 395, "client", "Browser", ["web, admin"])
    node(c, 100, 535, "mobile-client", "Android", ["Capacitor shell"])
    node(c, 100, 675, "client", "macOS app", ["Swift"])

    # ---- AWS cloud and region
    group(c, 200, 150, 1250, 1090, "AWS Cloud", stroke="#232f3e", icon="aws")
    group(c, 222, 196, 1228, 1068, "Region ap-southeast-1 (dev, the only environment, D-141)", stroke="#00a4a6", dash="7,5")

    # edge
    node(c, 340, 290, "cloudfront", "CloudFront", ["web + admin distributions"])
    node(c, 275, 450, "route-53", "Route 53", ["custom domain"], size=46)
    node(c, 410, 450, "acm", "ACM", ["TLS (us-east-1)"], size=46)
    node(c, 340, 610, "api-gateway", "API Gateway HTTP", ["/api/v1/*, throttling"])
    node(c, 340, 790, "api-gateway", "API Gateway WebSocket", ["holds the sockets"])
    node(c, 340, 950, "eventbridge", "EventBridge", ["schedules"], size=48)

    # compute
    node(c, 620, 450, "lambda", "7 SQS consumers", ["notification, chat, analytics,", "identity, media, moderation, realtime"])
    node(c, 620, 610, "lambda", "4 HTTP (+1 pending)", ["identity, chat, analytics,", "ai (+ notification D-189)"])
    node(c, 620, 790, "lambda", "chat-ws", ["connect, typing, call signals"])
    node(c, 620, 950, "lambda", "5 scheduled functions", ["2 relays, keepalive, backup, DR restore"])

    # integration
    node(c, 880, 450, "sqs", "7 SQS queues", ["one DLQ each"])
    node(c, 880, 610, "sns", "SNS topic", ["16 event types"])

    # data
    node(c, 1110, 290, "s3", "S3", ["web, admin, media, backup"])
    node(c, 1110, 790, "dynamodb", "DynamoDB", ["socket connections"])

    # operations
    c.out.append('<line x1="240" y1="1018" x2="1210" y2="1018" stroke="#b0bec5" stroke-width="1" stroke-dasharray="3,4"/>')
    node(c, 880, 950, "ssm", "Parameter Store", ["secrets, kill switches"], size=46)
    node(c, 1010, 950, "cloudwatch", "CloudWatch", ["logs, 32 alarms"], size=46)
    node(c, 1160, 950, "sns", "Alerts topic", ["e-mail, 15 alarms"], size=46)
    c.edge("path", [(1035, 950), (1135, 950)])
    node(c, 1110, 610, "iam", "IAM", ["role per function, CI role"], size=46)

    # ---- outside AWS
    group(c, 1274, 150, 1576, 1090, "Outside AWS (rented)", stroke="#78909c", dash="6,4")
    node(c, 1425, 255, "github-actions", "GitHub Actions", ["CI/CD, OIDC token"])
    node(c, 1425, 450, "postgresql", "Supabase", ["Auth; identity", "(notif/ai until D-184)"])
    node(c, 1425, 610, "postgresql", "Neon (4 projects)", ["chat, analytics live;", "notif, ai D-184 pending"])
    node(c, 1425, 790, "ai", "AI provider", ["Google Gemini (dev)"])
    node(c, 1425, 950, "cloudflare", "Cloudflare TURN", ["relay for 1-1 calls"])

    # ---- arrows
    # clients bus -> CloudFront and WebSocket API
    for y in (395, 535, 675):
        c.line([(132, y - 10), (186, y - 10)], "path")
    c.line([(186, 385), (186, 665)], "path")
    c.edge("path", [(186, 450), (210, 450), (210, 290), (306, 290)])
    label_at(c, 262, 280, "HTTPS")
    c.edge("runtime", [(186, 640), (196, 640), (196, 790), (306, 790)])
    label_at(c, 255, 780, "WSS")
    # edge -> compute
    c.edge("path", [(340, 356), (340, 578)])
    label_at(c, 340, 548, "/api/v1/*")
    c.edge("path", [(374, 290), (1076, 290)])
    label_at(c, 740, 280, "static bundles, signed media")
    c.edge("path", [(374, 610), (586, 610)])
    c.edge("path", [(374, 790), (586, 790)])
    c.edge("path", [(370, 950), (586, 950)])
    # events
    c.edge("path", [(654, 610), (846, 610)])
    label_at(c, 750, 600, "publish")
    c.edge("event", [(907, 610), (950, 610), (950, 450), (909, 450)])
    c.edge("event", [(846, 450), (654, 450)])
    label_at(c, 750, 440, "deliver")
    c.edge("path", [(654, 950), (790, 950), (790, 630), (846, 630)])
    label_at(c, 790, 880, "relays publish")
    # sockets
    c.edge("path", [(654, 790), (1076, 790)])
    label_at(c, 880, 780, "connections")
    # to the providers
    c.line([(1228, 520), (1262, 520)], "path")
    c.line([(1262, 450), (1262, 790)], "path")
    for y in (450, 610, 790):
        c.edge("path", [(1262, y), (1392, y)])
    label_at(c, 1262, 700, "TLS")
    # CI
    c.edge("supply", [(1392, 255), (1250, 255)])
    label_at(c, 1322, 245, "deploy")

    c.note(40, 1125, "The functions reach Supabase, Neon and the AI provider over TLS (drawn as one bus). Browsers call Supabase directly only to sign in (D-37) "
                     "and reach the TURN relay directly during a call.", 13.5)
    c.note(40, 1146, "Not drawn: which function uses which store (the container view names them), the Terraform state bucket, and the account's Lambda "
                     "concurrency limit (1,000 since 18 November).", 13.5)
    ly = 1190
    c.text(44, ly, "What an arrow means", 17, "bold", "start", "#455a64")
    ax = 44
    for k, lab in [("path", "request, publish or invoke"), ("event", "queue delivery"), ("runtime", "two-way connection"), ("supply", "deploy from CI")]:
        c.edge(k, [(ax + 4, ly + 28), (ax + 80, ly + 28)])
        c.label(k, ax + 92, ly + 33, lab, anchor="start", plate=False)
        ax += 92 + len(lab) * 8 + 50
    c.text(44, ly + 74, "Take-away: everything we run is serverless in one AWS region; the databases, the sign-in, the AI model and the call relay are rented.",
           15.5, "bold", "start", "#37474f")
    c.H = ly + 96
    c.save_fig("fig-b3-deployment")


if __name__ == "__main__":
    fig_deployment()
