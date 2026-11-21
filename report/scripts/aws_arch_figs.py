"""Two AWS-style architecture diagrams for the slides and the report, 16:9, 1920x1080 canvas, PNG at 2x (3840x2160).

  aws-arch.svg/png   "ott-chat on AWS, as built"       (every box read from terraform/live/dev/*.tf)
  aws-ha.svg/png     "High availability design"        (built / target / assumed, five failure scenarios)

Run (stdlib only; Chrome renders the PNG):
  cd report/scripts && python3 aws_arch_figs.py
  CHROME=/path/to/chrome python3 aws_arch_figs.py        # other Chrome
Writes the SVG and PNG to report/presentation/images/ and copies the PNGs to report/figures/ as fig-aws-arch.png and
fig-aws-ha.png.

Icons are the AWS Architecture Icons already in icons-arch/ (see arch_icons.py); no icon was added.

Facts (checked on main 5677c87, 2026-11-20):
  terraform/live/dev: edge.tf (HTTP API, CloudFront web + admin), domain.tf (Route 53, ACM), media.tf (S3 media, CloudFront
  signed URLs), websocket.tf (WebSocket API, chat-ws, DynamoDB connections), services.tf (4 HTTP functions, Gemini active),
  event-bus.tf (SNS topic, 7 queues, 7 DLQs, max_receive_count 5), outbox.tf (2 relays), keepalive.tf, backup.tf (19:00 UTC),
  dr-restore.tf (20:00 UTC, Singapore -> Sydney DBs), replication.tf (S3 CRR), alerts.tf (alerts topic, throttles / 5xx /
  DLQ alarms), neon.tf, neon-dr.tf (Sydney), ssm.tf; docs/ops/disaster-recovery.md and dr-failover.md (RTO 2 to 4 h,
  RPO up to 24 h, manual), docs/decisions.md D-142, D-151, D-162; docs/plan/architecture-vision.md section 1.
"""
import base64
import os
import shutil
import subprocess
import tempfile
from pathlib import Path
from xml.sax.saxutils import escape

HERE = Path(__file__).resolve().parent
ICONS = HERE / "icons-arch"
OUT = HERE.parent / "presentation" / "images"
FIGS = HERE.parent / "figures"
CHROME = os.environ.get("CHROME", "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome")

W, H = 1920, 1080
FONT = "Helvetica Neue, Helvetica, Arial, sans-serif"
INK, GREY = "#232f3e", "#546e7a"
TEAL, AZBLUE, ORANGE, TARGET, ASSUME, GREEN = "#00a4a6", "#147eba", "#ed7100", "#d84315", "#6a1b9a", "#2e7d32"

_uris = {}


def uri(name):
    if name not in _uris:
        _uris[name] = "data:image/png;base64," + base64.b64encode((ICONS / f"{name}.png").read_bytes()).decode()
    return _uris[name]


def tw(s, size, bold=False):
    """Rough text width in px (Helvetica)."""
    return len(s) * size * (0.56 if bold else 0.5)


class Fig:
    def __init__(self):
        self.out = []
        self.markers = {}
        self.w, self.h = W, H   # canvas size; slide figures set their own

    # ---- primitives
    def text(self, x, y, s, size=15, weight="normal", anchor="start", color=INK, italic=False, halo=False):
        st = f' font-style="italic"' if italic else ""
        h = ' stroke="#fff" stroke-width="4" paint-order="stroke" stroke-linejoin="round"' if halo else ""
        self.out.append(f'<text x="{x}" y="{y}" font-size="{size}" font-weight="{weight}" text-anchor="{anchor}" '
                        f'fill="{color}"{st}{h}>{escape(s)}</text>')

    def rect(self, x0, y0, x1, y1, stroke=INK, dash="", fill="none", sw=1.8, rx=0, opacity=1):
        self.out.append(f'<rect x="{x0}" y="{y0}" width="{x1 - x0}" height="{y1 - y0}" rx="{rx}" fill="{fill}" '
                        f'stroke="{stroke}" stroke-width="{sw}" stroke-dasharray="{dash}" opacity="{opacity}"/>')

    def marker(self, color):
        if color not in self.markers:
            self.markers[color] = f"m{len(self.markers)}"
        return self.markers[color]

    def arrow(self, pts, color=INK, sw=2.2, dash="", head=True, both=False):
        d = "M" + " L".join(f"{x},{y}" for x, y in pts)
        mid = self.marker(color)
        ms = f' marker-end="url(#{mid})"' if head else ""
        if both:
            ms += f' marker-start="url(#{mid}s)"'
        self.out.append(f'<path d="{d}" fill="none" stroke="{color}" stroke-width="{sw}" stroke-dasharray="{dash}" '
                        f'stroke-linejoin="round"{ms}/>')

    def plate(self, x, y, s, size=14.5, color="#37474f", italic=True):
        w = tw(s, size) + 12
        self.out.append(f'<rect x="{x - w / 2}" y="{y - size + 1}" width="{w}" height="{size + 6}" fill="#fff"/>')
        self.text(x, y, s, size, "normal", "middle", color, italic)

    def step(self, x, y, n, r=14.5):
        self.out.append(f'<circle cx="{x}" cy="{y}" r="{r}" fill="{ORANGE}"/>')
        self.text(x, y + 5.5, str(n), 16, "bold", "middle", "#fff")

    def pill(self, x, y, label, color):
        """A small tag: 'built', 'target' or 'assumed', centred at (x, y)."""
        w = tw(label, 12, True) + 14
        dash = {"built": "", "target": "4,3", "assumed": "2,3"}[label]
        self.out.append(f'<rect x="{x - w / 2}" y="{y - 9}" width="{w}" height="18" rx="9" fill="#fff" stroke="{color}" '
                        f'stroke-width="1.6" stroke-dasharray="{dash}"/>')
        self.text(x, y + 4.5, label, 12, "bold", "middle", color)

    # ---- AWS-style pieces
    def icon(self, x, y, name, size=56, opacity=1):
        self.out.append(f'<image href="{uri(name)}" x="{x - size / 2}" y="{y - size / 2}" width="{size}" height="{size}" '
                        f'opacity="{opacity}"/>')

    def node(self, x, y, icon, title, subs=(), size=56, ts=17, ss=14.5, opacity=1, color=INK):
        """Icon centred at (x, y) with the label under it (the AWS diagram convention)."""
        self.icon(x, y, icon, size, opacity)
        ty = y + size / 2 + 18
        self.text(x, ty, title, ts, "bold", "middle", color, halo=True)
        for i, s in enumerate(subs):
            self.text(x, ty + 17 * (i + 1), s, ss, "normal", "middle", "#455a64", halo=True)

    def group(self, x0, y0, x1, y1, label, stroke=INK, dash="", icon=None, fill="none", sw=1.8, size=15, color=None):
        self.rect(x0, y0, x1, y1, stroke, dash, fill, sw)
        lx = x0 + 10
        if icon:
            self.icon(x0 + 16, y0 + 16, icon, 32) if icon != "aws" else self.out.append(
                f'<image href="{uri("aws")}" x="{x0 + 2}" y="{y0 + 2}" width="44" height="30"/>')
            lx = x0 + 52
        self.text(lx, y0 + 23, label, size, "bold", "start", color or stroke)

    def wrap(self, x, y, s, width, size=15.5, lh=21, weight="normal", color=INK, anchor="start"):
        """Word-wrap s into lines of at most `width` px; returns the y after the last line."""
        words, line, lines = s.split(), "", []
        for w in words:
            t = (line + " " + w).strip()
            if tw(t, size, weight == "bold") > width and line:
                lines.append(line)
                line = w
            else:
                line = t
        lines.append(line)
        for i, l in enumerate(lines):
            self.text(x, y + i * lh, l, size, weight, anchor, color)
        return y + len(lines) * lh

    # ---- output
    def svg(self):
        defs = []
        for color, mid in self.markers.items():
            for suffix, d in (("", "M0,0 L12,6 L0,12 z"), ("s", "M12,0 L0,6 L12,12 z")):
                ref = 11 if not suffix else 1
                defs.append(f'<marker id="{mid}{suffix}" markerWidth="12" markerHeight="12" refX="{ref}" refY="6" orient="auto" '
                            f'markerUnits="userSpaceOnUse"><path d="{d}" fill="{color}"/></marker>')
        return (f'<svg xmlns="http://www.w3.org/2000/svg" width="{self.w}" height="{self.h}" viewBox="0 0 {self.w} {self.h}" '
                f'font-family="{FONT}"><defs>{"".join(defs)}</defs><rect width="{self.w}" height="{self.h}" fill="#fff"/>'
                + "".join(self.out) + "</svg>")

    def save(self, name):
        OUT.mkdir(parents=True, exist_ok=True)
        svg = self.svg()
        (OUT / f"{name}.svg").write_text(svg, encoding="utf-8")
        png = OUT / f"{name}.png"
        with tempfile.TemporaryDirectory() as tmp:
            html = Path(tmp) / "p.html"
            html.write_text(f'<html><head><meta charset="utf-8"></head><body style="margin:0">{svg}</body></html>', encoding="utf-8")
            ok = False
            for attempt in range(3):
                try:
                    subprocess.run([CHROME, "--headless=new", "--disable-gpu", "--hide-scrollbars", "--no-first-run",
                                    f"--user-data-dir={tmp}/profile{attempt}", "--force-device-scale-factor=2",
                                    f"--window-size={self.w},{self.h}", f"--screenshot={png}", html.as_uri()],
                                   stderr=subprocess.DEVNULL, timeout=90, check=True)
                    ok = True
                    break
                except (subprocess.SubprocessError, OSError):
                    continue
            if not ok:
                raise RuntimeError(f"chrome failed for {name}")
        return png


def title(c, t, sub):
    c.text(40, 46, t, 36, "bold", "start", INK)
    c.text(40, 74, sub, 18.5, "normal", "start", GREY, italic=True)


# =====================================================================================================================
def fig_arch():
    c = Fig()
    title(c, "ott-chat on AWS, as built",
          "dev, the only environment: one AWS account, region ap-southeast-1 (Singapore), read from terraform/live/dev on main")

    # ---- groups
    c.group(20, 100, 172, 940, "Clients", stroke=GREY, dash="6,4")
    c.group(208, 100, 1572, 940, "AWS Cloud", stroke=INK, icon="aws")
    c.group(224, 142, 1556, 928, "Region ap-southeast-1 (Singapore)", stroke=TEAL, dash="7,5", size=16)
    c.group(1592, 100, 1900, 940, "Outside AWS (rented)", stroke="#78909c", dash="6,4")

    # ---- clients
    c.node(96, 235, "client", "Web app", ["browser"])
    c.node(96, 455, "client", "Admin console", ["browser"])
    c.node(96, 675, "mobile-client", "Android, macOS", ["Capacitor, Swift"])
    for y in (235, 455, 675):
        c.arrow([(126, y), (192, y)], head=False)
    c.arrow([(192, 205), (192, 850)], head=False)

    # ---- edge row
    c.node(300, 305, "route-53", "Route 53", ["chat. and admin.chat.", "phufamily.com"], size=50)
    c.node(470, 205, "cloudfront", "CloudFront", ["web + admin distributions"])
    c.node(740, 205, "s3", "S3 web, admin", ["static bundles"])
    c.node(740, 320, "s3", "S3 media", ["signed URLs, key group"])
    c.arrow([(192, 305), (270, 305)], color="#78909c", dash="3,4")
    c.arrow([(192, 205), (439, 205)])
    c.arrow([(500, 205), (710, 205)])
    c.arrow([(500, 218), (600, 218), (600, 320), (710, 320)])
    c.plate(318, 195, "HTTPS")
    c.plate(231, 294, "DNS")
    c.step(246, 255, 1)
    c.step(604, 180, 2)
    c.plate(600, 270, "media", 14)

    # ---- request and event row
    c.node(470, 430, "api-gateway", "API Gateway HTTP", ["/api/v1/*, throttling"])
    c.node(740, 430, "lambda", "4 HTTP functions", ["identity, chat,", "analytics, ai"])
    c.node(990, 430, "sns", "SNS events topic", ["11 event types"])
    c.node(1210, 430, "sqs", "7 SQS queues", ["one per consumer"])
    c.node(1440, 430, "lambda", "7 consumers", ["notification, chat, analytics,", "identity, media,", "moderation, realtime"], ss=14)
    c.arrow([(470, 285), (470, 397)])
    c.plate(528, 345, "origin /api/v1/*")
    c.step(445, 345, 3)
    c.arrow([(500, 430), (708, 430)])
    c.arrow([(772, 422), (962, 422)])
    c.plate(866, 411, "publish")
    c.step(868, 384, 4)
    c.arrow([(1018, 430), (1182, 430)], color="#6a1b9a", dash="9,5")
    c.plate(1100, 419, "fan out")
    c.step(1100, 392, 5)
    c.arrow([(1238, 430), (1408, 430)], color="#6a1b9a", dash="9,5")
    c.plate(1323, 419, "deliver")

    # ---- failures: DLQ -> alarm -> alerts
    c.icon(1210, 575, "sqs", 56)
    c.out.append('<rect x="1176" y="550" width="38" height="17" rx="3" fill="#c62828"/>')
    c.text(1195, 563, "DLQ", 12.5, "bold", "middle", "#fff")
    c.text(1210, 575 + 46, "7 dead-letter queues", 17, "bold", "middle", INK, halo=True)
    c.text(1210, 575 + 63, "after 5 failed deliveries", 14.5, "normal", "middle", "#455a64", halo=True)
    c.arrow([(1210, 497), (1210, 543)], color="#6a1b9a", dash="9,5")
    c.node(1440, 575, "cloudwatch", "CloudWatch alarms", ["DLQ depth, throttles, 5xx"])
    c.arrow([(1240, 575), (1408, 575)], color="#c62828")
    c.plate(1325, 564, "alarm on 1st message")
    c.step(1325, 536, 6)
    c.node(1440, 740, "sns", "SNS alerts topic", ["e-mail subscribers"])
    c.arrow([(1440, 640), (1440, 706)], color="#c62828")

    # ---- schedules
    c.node(470, 650, "eventbridge", "EventBridge", ["schedules"], size=50)
    c.node(740, 575, "lambda", "2 outbox relays", ["identity every minute,", "chat hourly and on write"], ss=13.5)
    c.node(740, 730, "lambda", "3 scheduled functions", ["keepalive, backup, dr-restore"], ss=13.5)
    c.arrow([(497, 650), (610, 650)], head=False)
    c.arrow([(610, 650), (610, 575), (708, 575)])
    c.arrow([(610, 650), (610, 730), (708, 730)])
    c.step(570, 625, 8)
    c.arrow([(772, 570), (905, 570), (905, 440), (962, 440)])
    c.plate(905, 515, "relay publish")
    c.node(990, 730, "s3", "S3 backup bucket", ["versioned, copied to Sydney"], ss=13.5)
    c.arrow([(772, 730), (962, 730)])
    c.plate(866, 719, "dump 19:00 UTC")

    # ---- websocket row
    c.node(470, 860, "api-gateway", "API Gateway WebSocket", ["wss, holds the sockets"])
    c.node(740, 860, "lambda", "chat-ws", ["connect, typing, call signals"], ss=13.5)
    c.node(990, 860, "dynamodb", "DynamoDB", ["socket connections"])
    c.arrow([(192, 860), (437, 860)])
    c.plate(300, 849, "WSS")
    c.step(260, 818, 7)
    c.arrow([(503, 860), (708, 860)])
    c.arrow([(772, 860), (958, 860)])
    c.node(1210, 860, "ssm", "Parameter Store", ["secrets, kill switches"], size=50)

    # ---- providers
    c.node(1746, 260, "postgresql", "Supabase Postgres", ["identity and sign-in", "(Auth)"])
    c.node(1746, 480, "postgresql", "4 Neon projects", ["chat, analytics,", "notification, ai", "(last two D-184, pending)"])
    c.node(1746, 690, "ai", "Gemini (active)", ["OpenAI switchable (D-142)"])
    c.arrow([(1470, 430), (1580, 430)], head=False)
    c.arrow([(1580, 260), (1580, 690)], head=False)
    for y in (260, 480, 690):
        c.arrow([(1580, y), (1712, y)])
    c.plate(1580, 360, "TLS")
    c.step(1520, 410, 4)

    # ---- legend
    steps = [
        "Route 53 resolves the custom domain; the app loads over HTTPS",
        "CloudFront serves the bundles from S3 and media by signed URL",
        "API calls go through CloudFront to API Gateway HTTP, then a Lambda",
        "The Lambda writes its own database, then publishes to SNS",
        "SNS fans out to 7 SQS queues; 7 consumers process them",
        "After 5 failed deliveries: DLQ, alarm, e-mail to a person",
        "Browsers keep a WebSocket; chat-ws stores it in DynamoDB",
        "EventBridge runs relays, keepalive, backup, dr-restore",
    ]
    c.out.append(f'<line x1="40" y1="956" x2="1880" y2="956" stroke="#cfd8dc"/>')
    for i, s in enumerate(steps):
        col, row = divmod(i, 4)
        x, y = 40 + col * 620, 984 + row * 24
        c.step(x + 10, y - 5, i + 1, 10.5)
        c.out[-1] = c.out[-1].replace('font-size="16"', 'font-size="12.5"')
        c.text(x + 30, y, s, 15.5, "normal", "start", INK)
    lx = 1300
    c.text(lx, 984, "Arrows", 16, "bold", "start", GREY)
    for i, (col, dash, lab) in enumerate([(INK, "", "request or publish"), ("#6a1b9a", "9,5", "queue delivery"),
                                          ("#c62828", "", "failure and alarm"), ("#78909c", "3,4", "DNS lookup")]):
        x = lx + (i % 2) * 290
        y = 1010 + (i // 2) * 26
        c.arrow([(x, y - 5), (x + 56, y - 5)], color=col, dash=dash, sw=2.2)
        c.text(x + 66, y, lab, 15.5)
    c.text(lx, 1070, "Orange number = flow step. One arrow stands for every Lambda to database or AI call.", 14, "normal", "start", GREY, italic=True)
    return c


# =====================================================================================================================
def fig_ha(slide=False):
    """slide=True: the slide variant, same drawing without the two weakness phrases (assumption box worded neutrally)."""
    c = Fig()
    title(c, "High availability design",
          "what survives an AZ, a database or a region" if slide else
          "what survives an AZ, a database or a region; no automatic failover between regions")

    # ---- global edge
    c.group(20, 118, 200, 790, "Edge", stroke=GREY, dash="6,4")
    c.node(110, 165, "users", "Users", ["web, admin, mobile"], size=50, ss=13.5)
    c.node(110, 320, "cloudfront", "CloudFront", ["global edge,", "multi-AZ by design"], ss=13.5)
    c.node(110, 600, "route-53", "Route 53", (["DNS"] if slide else ["DNS, no health", "checks, no failover"]), size=50, ss=13.5)
    c.arrow([(110, 238), (110, 289)])
    c.arrow([(142, 330), (231, 330), (231, 240), (285, 240)])
    c.plate(178, 349, "HTTPS", 13.5)

    # ---- Region A
    c.group(222, 118, 1300, 790, "Region ap-southeast-1 (Singapore), primary", stroke=TEAL, dash="7,5", size=16)
    c.rect(240, 152, 1282, 330, stroke=TEAL, fill="#f3fafa", sw=1.6, rx=8)
    c.text(254, 173, "Regional services: multi-AZ by AWS design, drawn across both AZs", 14.5, "bold", "start", TEAL)
    c.pill(1236, 169, "built", GREEN)
    xs = [320, 465, 610, 755, 900, 1045, 1190]
    c.node(xs[0], 240, "api-gateway", "API Gateway", ["HTTP + WebSocket"], size=52, ts=16, ss=13.5)
    c.node(xs[1], 240, "lambda", "Lambda", ["17 functions"], size=52, ts=16, ss=13.5)
    c.node(xs[2], 240, "sns", "SNS", ["events topic"], size=52, ts=16, ss=13.5)
    c.node(xs[3], 240, "sqs", "SQS", ["7 queues, 7 DLQs"], size=52, ts=16, ss=13.5)
    c.node(xs[4], 240, "dynamodb", "DynamoDB", ["connections"], size=52, ts=16, ss=13.5)
    c.node(xs[5], 240, "s3", "S3", ["web, media"], size=52, ts=16, ss=13.5)
    c.node(xs[6], 240, "cloudwatch", "CloudWatch", ["alarms, e-mail"], size=52, ts=16, ss=13.5)
    for a, b in ((0, 1), (1, 2), (2, 3)):
        c.arrow([(xs[a] + 30, 240), (xs[b] - 30, 240)], sw=1.8)

    # ---- two AZs
    c.rect(242, 352, 690, 664, stroke=AZBLUE, dash="8,5", sw=1.8)
    c.text(254, 375, "Availability Zone a", 15.5, "bold", "start", AZBLUE)
    c.rect(852, 352, 1282, 664, stroke=AZBLUE, dash="8,5", sw=1.8)
    c.text(864, 375, "Availability Zone b", 15.5, "bold", "start", AZBLUE)

    c.node(466, 440, "postgresql", "Supabase Postgres", ["primary: identity", "and Auth"], size=52, ts=16, ss=13.5)
    c.node(466, 570, "postgresql", "Neon Postgres", ["primary: chat, analytics,", "notification, ai (D-184)"], size=52, ts=16, ss=13.5)
    c.pill(566, 420, "built", GREEN)
    c.pill(566, 550, "built", GREEN)
    for y, t in ((440, "Supabase standby"), (570, "Neon standby")):
        c.rect(960, y - 40, 1176, y + 66, stroke=ASSUME, dash="2,4", sw=1.8, rx=6)
        c.node(1068, y, "postgresql", t, ["promoted on failure"], size=52, ts=16, ss=13.5, opacity=0.55)
        c.pill(1152, y - 36, "assumed", ASSUME)
        c.arrow([(500, y), (958, y)], color=ASSUME, dash="2,5", sw=2.4)
        c.plate(771, y - 9, "replication", 13.5, ASSUME)
    c.arrow([(466, 330), (466, 405)])
    c.plate(516, 352, "TLS", 13.5)

    # ---- DR path in Region A
    c.node(440, 722, "lambda", "backup Lambda", ["daily 19:00 UTC"], size=46, ts=15.5, ss=13.5)
    c.node(740, 722, "s3", "S3 backup bucket", ["versioned"], size=46, ts=15.5, ss=13.5)
    c.arrow([(440, 664), (440, 697)])
    c.plate(500, 681, "reads both DBs", 13)
    c.arrow([(468, 722), (708, 722)])
    c.pill(386, 722, "built", GREEN)
    c.pill(796, 694, "built", GREEN)

    # ---- Region B
    c.group(1322, 118, 1900, 790, "Region ap-southeast-2 (Sydney), pilot light", stroke=TEAL, dash="7,5", size=16)
    c.rect(1340, 156, 1882, 378, stroke=TARGET, dash="8,5", sw=2.2, rx=8, fill="#fff8f4")
    for i, ic in enumerate(["api-gateway", "lambda", "sns", "sqs", "dynamodb"]):
        c.icon(1388 + i * 76, 214, ic, 46, 0.5)
    c.text(1611, 285, "Sydney stack: Lambda, API Gateway, SQS, SNS, DynamoDB", 15.5, "bold", "middle", TARGET)
    c.text(1611, 306, "nothing runs; built from live/dev-dr only at failover", 14.5, "normal", "middle", TARGET)
    c.text(1611, 327, "RTO about 2 to 4 h, mostly this build", 14.5, "normal", "middle", TARGET)
    c.pill(1770, 178, "target", TARGET)

    c.node(1450, 510, "postgresql", "Supabase Sydney", ["identity standby,", "loaded daily"], size=52, ts=16, ss=13.5)
    c.node(1740, 510, "postgresql", "Neon Sydney", ["chat + analytics standby,", "notification, ai: D-184"], size=52, ts=16, ss=13.5)
    c.pill(1526, 490, "built", GREEN)
    c.pill(1816, 490, "built", GREEN)
    c.arrow([(1450, 378), (1450, 478)], color=TARGET, dash="7,4")
    c.arrow([(1740, 378), (1740, 478)], color=TARGET, dash="7,4")
    c.plate(1595, 436, "after cut-over", 13.5, TARGET)

    c.node(1450, 722, "s3", "S3 backup replica", ["Sydney bucket, versioned"], size=46, ts=15.5, ss=13.5)
    c.node(1740, 722, "s3", "S3 media replica", ["replicated, read at failover"], size=46, ts=15.5, ss=13.5)
    c.pill(1500, 694, "built", GREEN)
    c.pill(1790, 694, "built", GREEN)
    c.arrow([(772, 722), (1418, 722)])
    c.plate(1090, 711, "S3 replication (CRR)", 14)
    c.arrow([(1450, 690), (1450, 618), (1740, 618), (1740, 600)], head=True)
    c.arrow([(1450, 690), (1450, 598)])
    c.plate(1595, 607, "daily restore 20:00 UTC", 14)
    c.text(1595, 664, "Lambda ott-dr-restore, in Singapore", 13.5, "normal", "middle", "#455a64", italic=True)

    # ---- manual cut-over path across the top
    c.arrow([(143, 305), (186, 305), (186, 96), (1840, 96), (1840, 152)], color=TARGET, dash="9,5", sw=2.4)
    c.plate(930, 100, "manual cut-over: a person repoints the CloudFront origins to Sydney (target)", 14.5, TARGET, False)

    # ---- numbered scenarios on the diagram
    c.step(672, 372, 1, 15)
    c.step(771, 408, 2, 15)
    c.step(392, 207, 3, 15)
    c.step(782, 205, 4, 15)
    c.step(560, 96, 5, 15)

    # ---- scenario table
    c.out.append('<line x1="40" y1="808" x2="1880" y2="808" stroke="#cfd8dc"/>')
    items = [
        (1, "AZ loss", "Lambda, API Gateway, SQS, SNS, DynamoDB and S3 keep serving from the other AZ (AWS design). "
                       "The Postgres standby in AZ b takes over (assumed). Automatic, nobody acts."),
        (2, "Database failover", "The provider promotes the standby (assumed). Our side: pool timeouts and a 503 on a DB "
                                 "outage; the web client resends with the same clientMsgId."),
        (3, "Lambda throttling", "API Gateway answers 429 with Retry-After; an account-wide Lambda throttle gives 5xx. The client "
                                 "retries; the throttles alarm e-mails the alerts topic."),
        (4, "Poison message", "A consumer keeps failing: after 5 deliveries SQS moves the message to that queue's DLQ, the "
                              "DLQ alarm (first message) e-mails the alerts topic, other messages keep flowing."),
        (5, "Region loss", ("Manual cut-over: a person follows dr-failover.md. RTO about 2 to 4 h, RPO up to 24 h (daily dump). "
                            "Everyone signs in again (new Supabase JWT keys).") if slide else
                           ("Manual, no Route 53 health checks. A person follows dr-failover.md. RTO about 2 to 4 h (estimate, not "
                            "drilled), RPO up to 24 h (daily dump). Everyone signs in again (new Supabase JWT keys).")),
    ]
    cols = [(40, 850), (970, 910)]
    pos = [(0, 832), (0, 898), (0, 964), (1, 832), (1, 898)]
    for (n, head, body), (ci, y) in zip(items, pos):
        x, w = cols[ci]
        c.step(x + 15, y - 5, n, 15)
        c.text(x + 40, y, head, 16.5, "bold", "start", INK)
        c.wrap(x + 40 + tw(head, 16.5, True) + 12, y, body, w - 60 - tw(head, 16.5, True), 15, 20)

    # ---- assumption and legend
    c.rect(970, 982, 1880, 1068, stroke=ASSUME, dash="2,4", fill="#faf5fc", sw=1.8, rx=6)
    c.text(984, 1004, "Assumption", 16, "bold", "start", ASSUME)
    c.wrap(984, 1025, "Managed Postgres (Supabase, Neon) assumed Multi-AZ with automatic failover." if slide else
           "Supabase and Neon (managed Postgres providers) are assumed Multi-AZ with automatic failover: not verified, not "
           "contracted. Docs today: Supabase Free is one instance in one AZ; Neon stores across AZs.",
           880, 14.5, 19)
    c.text(40, 1030, "Legend", 16, "bold", "start", GREY)
    x = 40
    y = 1056
    c.rect(x, y - 15, x + 46, y + 3, stroke=GREEN, sw=2)
    c.text(x + 56, y, "built", 15)
    x += 110
    c.rect(x, y - 15, x + 46, y + 3, stroke=TARGET, dash="6,4", sw=2)
    c.text(x + 56, y, "target, not built", 15)
    x += 190
    c.rect(x, y - 15, x + 46, y + 3, stroke=ASSUME, dash="2,4", sw=2)
    c.text(x + 56, y, "assumed, provider side", 15)
    x += 240
    c.step(x + 10, y - 6, 1, 11)
    c.out[-1] = c.out[-1].replace('font-size="16"', 'font-size="12.5"')
    c.text(x + 28, y, "failure scenario", 15)
    return c


def main():
    FIGS.mkdir(parents=True, exist_ok=True)
    for name, fn, fig in (("aws-arch", fig_arch, "fig-aws-arch.png"), ("aws-ha", fig_ha, "fig-aws-ha.png")):
        png = fn().save(name)
        shutil.copyfile(png, FIGS / fig)
        print("wrote", png, "and", FIGS / fig)
    png = fig_ha(slide=True).save("aws-ha-slide")   # slides only; the report keeps the full wording
    print("wrote", png)


if __name__ == "__main__":
    main()
