"""Chapter 3 deployment view: where every part runs, on AWS and at the rented providers.
Run:  cd report/scripts && CHROME=/usr/bin/google-chrome python3 brief_ch3_deploy_figs.py

Facts: terraform/live/dev/*.tf (edge.tf, services.tf, websocket.tf, event-bus.tf, outbox.tf, keepalive.tf, backup.tf,
media.tf, domain.tf, neon.tf, calls.tf, ssm.tf), terraform/bootstrap/oidc.tf, docs/decisions.md D-02, D-37, D-129,
D-141, D-142, D-151, D-153.
"""
from ott_kit_c123 import Fig
from kit import text_w, INK


def caption_at(c, x, y, s):
    """A group caption at a chosen point of the border, so no arrow crosses it."""
    tw = text_w(s, 14.5, True) + 14
    c.out.append(f'<rect x="{x - 7}" y="{y - 11}" width="{tw}" height="20" fill="#f7f8fa"/>')
    c.text(x, y + 5, s, 14.5, "bold", "start", INK)


def fig_deployment():
    c = Fig(4, "Deployment view: AWS and the rented providers",
            "what runs where on main; dev is the only environment, in one AWS region, with four providers outside AWS", W=1400)

    # ---- clients and CI, outside every boundary
    for x, t, d in [(170, "Browsers", "web and admin apps"), (420, "Android app", "Capacitor shell"), (670, "macOS app", "Swift")]:
        c.box(x, 150, t, [d], "client", w=210, h=60, title_size=15, line_gap=19)
        c.line([(x, 180), (x, 205)], "path")
    c.line([(170, 205), (880, 205)], "path")
    c.box(1195, 150, "GitHub Actions", ["CI/CD; OIDC token, no stored key"], "external", w=290, h=60, title_size=15,
          line_gap=19, tag_text="CI/CD")

    # ---- the AWS account
    c.group(36, 252, 992, 838)
    caption_at(c, 60, 838, "AWS account, region ap-southeast-1 (dev only, D-141)")

    # edge row
    c.box(150, 305, "Route 53 + ACM", ["custom domain, TLS", "(certificates in us-east-1)"], "external", w=200, h=78,
          title_size=15, line_gap=19, tag_text="EDGE")
    c.box(400, 305, "CloudFront x2", ["web and admin bundles,", "/api/v1/*, signed media"], "external", w=230, h=78,
          title_size=15, line_gap=19, tag_text="EDGE")
    c.box(660, 305, "API Gateway HTTP", ["routes by path,", "throttling (D-148)"], "external", w=200, h=78,
          title_size=15, line_gap=19, tag_text="EDGE")
    c.box(880, 305, "API Gateway WS", ["holds the sockets", "(D-02)"], "external", w=180, h=78,
          title_size=15, line_gap=19, tag_text="EDGE")
    c.edge("path", [(400, 205), (400, 264)], "HTTPS", 440, 226)
    c.edge("runtime", [(880, 205), (880, 264)], "WSS", 918, 226)
    c.edge("path", [(516, 305), (558, 305)])
    c.label("path", 537, 370, "origin secret", prefix=False)

    # Lambda row
    c.group(48, 392, 980, 512)
    caption_at(c, 70, 392, "AWS Lambda: 16 functions, nodejs22.x, alias live")
    c.box(150, 455, "Scheduled", ["2 outbox relays, keepalive,", "backup (EventBridge)"], "service", w=200, h=78,
          title_size=15, line_gap=19, tag_text="FUNCTION")
    c.box(400, 455, "7 SQS consumers", ["notification, chat, analytics,", "identity, media, moderation,", "realtime"],
          "service", w=260, h=90, title_size=15, line_gap=18, tag_text="FUNCTION")
    c.box(660, 455, "4 HTTP functions", ["identity, chat,", "analytics, ai"], "service", w=200, h=78,
          title_size=15, line_gap=19, tag_text="FUNCTION")
    c.box(880, 455, "chat-ws", ["connect, typing,", "call signalling"], "service", w=180, h=78,
          title_size=15, line_gap=19, tag_text="FUNCTION")
    c.edge("path", [(660, 345), (660, 415)])
    c.edge("path", [(880, 345), (880, 415)])

    # messaging and data row
    c.box(150, 618, "S3", ["web, admin, media,", "backup, Terraform state"], "store", w=210, h=96, title_size=15, line_gap=19)
    c.box(400, 610, "7 SQS queues", ["each with a DLQ", "(3 tries, 14 days)"], "queue", w=220, h=74, title_size=15, line_gap=19)
    c.box(660, 610, "SNS topic", ["11 event types", "raw delivery"], "queue", w=200, h=74, title_size=15, line_gap=19)
    c.box(880, 618, "DynamoDB", ["socket connections,", "TTL 24 h"], "store", w=180, h=96, title_size=15, line_gap=19)
    c.edge("path", [(150, 494), (150, 566)], "backup", 186, 532)
    c.edge("path", [(660, 494), (660, 572)], "publish", 698, 532)
    c.edge("event", [(559, 610), (512, 610)])
    c.edge("event", [(400, 572), (400, 501)], "deliver", 440, 532)
    c.edge("path", [(880, 494), (880, 566)])

    # operations row
    c.box(170, 770, "SSM Parameter Store", ["secrets, AI kill switches"], "store", w=240, h=84, title_size=15, line_gap=19)
    c.box(450, 765, "CloudWatch", ["logs (7 days), alarms", "with no action yet"], "external", w=230, h=72,
          title_size=15, line_gap=19, tag_text="OPS")
    c.box(730, 765, "IAM", ["one role per function;", "CI role trusts GitHub OIDC"], "doc", w=250, h=72,
          title_size=15, line_gap=19, tag_text="IAM")

    # CI into AWS
    c.edge("supply", [(1195, 180), (1195, 222), (965, 222), (965, 252)], "deploys code, syncs bundles", 1085, 214)

    # ---- the rented providers
    c.group(1030, 240, 1364, 838, "Rented outside AWS")
    c.box(1200, 320, "Supabase", ["Auth: sign-in, JWT", "Postgres: identity,", "notification, ai"], "external", w=290, h=96,
          title_size=15, line_gap=19, tag_text="RENTED")
    c.box(1200, 460, "Neon", ["Postgres: chat, analytics", "two projects, scale to zero"], "external", w=290, h=80,
          title_size=15, line_gap=19, tag_text="RENTED")
    c.box(1200, 595, "AI provider", ["Google Gemini on dev;", "OpenAI behind the same port"], "external", w=290, h=80,
          title_size=15, line_gap=19, tag_text="RENTED")
    c.box(1200, 740, "Cloudflare TURN", ["relay for 1-1 calls when peers", "cannot connect (D-153)"], "external", w=290,
          h=80, title_size=15, line_gap=19, tag_text="RENTED")
    # Lambda to the providers: one bus on the right
    c.line([(980, 452), (1012, 452)], "path")
    c.line([(1012, 320), (1012, 595)], "path")
    for y in (320, 460, 595):
        c.edge("path", [(1012, y), (1053, y)])
    c.label("path", 1012, 532, "TLS", prefix=False)

    c.note(44, 872, "Browsers reach Supabase directly only for the sign-in call (D-37), and reach the TURN relay directly during a call; "
                    "every other request goes through CloudFront or API Gateway.", 13.5)
    c.note(44, 893, "Not drawn: arrows from each function to the stores it uses (the container view names them), and the account-wide "
                    "Lambda concurrency limit of 10.", 13.5)
    c.legend_block(930, [("client", "Client program", "CLIENT"), ("external", "Managed service or rented provider", "EDGE / RENTED"),
                         ("service", "Lambda functions we wrote", "FUNCTION"), ("queue", "Topic or queue", "QUEUE"),
                         ("store", "Data store", "STORE"), ("doc", "Access rules", "IAM")],
                   ["path", ("event", "queue delivery"), ("runtime", "two-way connection"), ("supply", "deploy (CI)")],
                   "Take-away: everything we run is serverless in one AWS region; the databases, the sign-in, the AI model and the call relay are rented.")
    c.save_fig("fig-b3-deployment")


if __name__ == "__main__":
    fig_deployment()
