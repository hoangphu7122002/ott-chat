"""Chapter 6 figures.   python3 report/scripts/ch06_figs.py [name ...]   (Google Chrome needed; run ch07_imports.py and ch07_ast.mjs first)
Out: report/figures/fig-ch06-<name>.png.  Counts come from report/data/ch07-layer-matrix.csv, ch07-components.csv, ch07-interfaces.csv."""
from __future__ import annotations

import csv
import sys
from collections import Counter

import ott_graph as g
from ott_kit_c467 import Notation, titled_n

DATA = g.ROOT / "report" / "data"


def matrix():
    rows = list(csv.reader(open(DATA / "ch07-layer-matrix.csv")))
    head = rows[0][1:]
    return {r[0]: {h: int(v) for h, v in zip(head, r[1:])} for r in rows[1:]}


def fig_layers():
    m = matrix()
    c = titled_n(1000, 760, "6.1", "Layers and the dependency rule",
                 "each arrow is an import; the number is how many file-to-file imports exist across the seven services")
    cx = 300
    c.card(cx, 150, 400, 66, "entrypoints", [f"one per Lambda, wires everything"], "entry", ts=18, ls=14)
    c.card(165, 290, 250, 66, "adapters in", ["HTTP, WebSocket, SQS"], "adapter", ts=18, ls=14)
    c.card(435, 290, 250, 66, "adapters out", ["Postgres, SNS, S3, DynamoDB, HTTP"], "adapter", ts=18, ls=13)
    c.card(cx, 440, 440, 70, "application", ["use cases and port interfaces"], "usecase", ts=18, ls=14)
    c.card(cx, 580, 300, 66, "domain", ["pure rules, no I/O"], "domain", ts=18, ls=14)
    c.card(cx, 700, 300, 50, "kernel", ["Result, errors, clock, ids"], "service", ts=17, ls=13, tag_text="KERNEL")
    c.card(800, 290, 200, 66, "platform", ["http, postgres, storage"], "service", ts=18, ls=13, tag_text="PLATFORM")
    c.card(800, 440, 200, 70, "contract", ["public types, events"], "contract", ts=18, ls=14)
    def n(a, b):
        return m[a][b]
    # entrypoints down
    c.edge("supply", [(200, 183), (165, 257)]); c.label("supply", 150, 225, str(n("entrypoints", "adapters-in")), plate=True, prefix=False)
    c.edge("supply", [(400, 183), (435, 257)]); c.label("supply", 450, 225, str(n("entrypoints", "adapters-out")), plate=True, prefix=False)
    # adapters to application
    c.edge("supply", [(165, 323), (200, 405)]); c.label("supply", 150, 370, str(n("adapters-in", "application")), plate=True, prefix=False)
    c.edge("supply", [(435, 323), (400, 405)]); c.label("supply", 450, 370, str(n("adapters-out", "application")), plate=True, prefix=False)
    # application -> domain, domain -> kernel
    c.edge("supply", [(cx, 475), (cx, 547)]); c.label("supply", cx + 30, 515, str(n("application", "domain")), plate=True, prefix=False)
    c.edge("supply", [(cx, 613), (cx, 675)]); c.label("supply", cx + 30, 650, str(n("domain", "kernel")), plate=True, prefix=False)
    # to platform and contract (right column)
    plat = n("adapters-in", "platform/http") + sum(n("adapters-out", k) for k in ("platform/http", "platform/postgres", "platform/storage")) + \
        sum(n("entrypoints", k) for k in ("platform/http", "platform/postgres", "platform/storage", "platform/(root)"))
    c.edge("supply", [(560, 290), (698, 290)]); c.label("supply", 628, 276, str(n("adapters-out", "platform/http") + n("adapters-out", "platform/postgres") + n("adapters-out", "platform/storage")) + f" (adapters in: {n('adapters-in', 'platform/http')})", plate=True, prefix=False)
    c.edge("supply", [(520, 440), (698, 440)]); c.label("supply", 610, 426, str(n("application", "contract")), plate=True, prefix=False)
    # forbidden imports: dashed with a cross, count 0 (verified)
    def forbidden(pts, mark, label):
        c.line(pts, "supply")
        x, y = mark
        c.raw(f'<circle cx="{x}" cy="{y}" r="15" fill="#ffffff" stroke="#263238" stroke-width="3"/>')
        c.raw(f'<path d="M{x - 7},{y - 7} L{x + 7},{y + 7} M{x + 7},{y - 7} L{x - 7},{y + 7}" stroke="#263238" stroke-width="3.2"/>')
        c.text(x + 24, y + 5, label, 14.5, "bold", "start")
    forbidden([(450, 590), (610, 590), (610, 500), (522, 500)], (610, 545), "domain to application: 0")
    forbidden([(80, 475), (24, 475), (24, 290), (40, 290)], (24, 382), "")
    c.raw(f'<text x="8" y="382" font-size="14.5" font-weight="bold" transform="rotate(-90 8 382)" text-anchor="middle" fill="#263238">application to adapters: 0</text>')
    c.finish(760,
             [("entry", "entrypoint", "ENTRYPOINT"), ("adapter", "adapter", "ADAPTER"), ("usecase", "use cases", "USE CASE"), ("domain", "domain", "DOMAIN"),
              ("service", "shared code", "KERNEL"), ("contract", "public contract", "CONTRACT")],
             [("supply", "imports (count of file edges)")],
             f"imports run one way only: domain imports the kernel ({n('domain', 'kernel')}) and nothing above it, and the crossed arrows measure 0.")
    c.out_png("fig-ch06-layers.png")


def fig_matrix():
    m = matrix()
    c = titled_n(1000, 620, "6.2", "Measured dependency matrix between layers",
                 "rows import columns; a hatched cell is forbidden by .dependency-cruiser.cjs, and all of them count 0")
    rows = ["domain", "application", "adapters-in", "adapters-out", "entrypoints"]
    cols = ["domain", "application", "adapters-in", "adapters-out", "entrypoints", "contract", "kernel", "platform"]
    forb = {"domain": {"application", "adapters-in", "adapters-out", "entrypoints", "contract", "platform"},
            "application": {"adapters-in", "adapters-out", "entrypoints", "platform"},
            "adapters-in": {"adapters-out", "entrypoints"}, "adapters-out": {"adapters-in", "entrypoints"}, "entrypoints": set()}
    x0, y0, cw, rh = 190, 170, 98, 62
    c.raw('<defs><pattern id="p-forb" width="9" height="9" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><line x1="0" y1="0" x2="0" y2="9" stroke="#6d6d6d" stroke-width="2"/></pattern></defs>')
    for j, col in enumerate(cols):
        c.text(x0 + j * cw + cw / 2, y0 - 14, col, 14.5, "bold")
    c.text(x0 - 150, y0 - 14, "rows import columns", 14.5, "normal", "start", "#455a64", "italic")
    bad = 0
    for i, r in enumerate(rows):
        c.text(x0 - 12, y0 + i * rh + rh / 2 + 5, r, 15.5, "bold", "end")
        for j, col in enumerate(cols):
            if col == "platform":
                v = sum(v for k, v in m[r].items() if k.startswith("platform/"))
            else:
                v = m[r][col]
            x, y = x0 + j * cw, y0 + i * rh
            if r == col:
                c.raw(f'<rect x="{x}" y="{y}" width="{cw}" height="{rh}" fill="#eceff1" stroke="#263238" stroke-width="1.4"/>')
            elif col in forb[r]:
                c.raw(f'<rect x="{x}" y="{y}" width="{cw}" height="{rh}" fill="url(#p-forb)" stroke="#263238" stroke-width="1.4"/>')
                c.raw(f'<rect x="{x + 28}" y="{y + 16}" width="42" height="30" fill="#ffffff" stroke="#263238" stroke-width="1"/>')
                bad += v
            else:
                c.raw(f'<rect x="{x}" y="{y}" width="{cw}" height="{rh}" fill="#ffffff" stroke="#263238" stroke-width="1.4"/>')
            c.text(x + cw / 2, y + rh / 2 + 7, str(v), 19, "bold")
    assert bad == 0, "a forbidden cell is not zero"
    c.H = 560
    # custom legend
    ly = 505
    c.text(44, ly, "What a cell is", 18, "bold", "start", "#455a64")
    c.raw(f'<rect x="44" y="{ly + 14}" width="70" height="34" fill="url(#p-forb)" stroke="#263238" stroke-width="1.4"/>')
    c.raw(f'<rect x="64" y="{ly + 22}" width="30" height="18" fill="#ffffff" stroke="#263238"/>')
    c.text(124, ly + 37, "forbidden import: the count is 0 (rules 1 to 6)", 15.5, anchor="start")
    c.raw(f'<rect x="520" y="{ly + 14}" width="70" height="34" fill="#ffffff" stroke="#263238" stroke-width="1.4"/>')
    c.text(600, ly + 37, "allowed: file-to-file imports", 15.5, anchor="start")
    c.raw(f'<rect x="780" y="{ly + 14}" width="40" height="34" fill="#eceff1" stroke="#263238" stroke-width="1.4"/>')
    c.text(830, ly + 37, "same layer", 15.5, anchor="start")
    y = c.take(ly + 90, f"the forbidden half of the matrix is empty ({bad} imports); adapters and entrypoints depend inward, never the reverse.")
    c.H = int(y + 30)
    c.out_png("fig-ch06-matrix.png")


FAKES = {"MessageRepository": "FakeMessageRepository", "ConversationRepository": "FakeConversationRepository",
         "MembershipRepository": "FakeMembershipRepository", "MediaUrlSigner": "FakeMediaUrlSigner", "EventPublisher": "RecordingEventPublisher",
         "BlockChecker": "FakeBlockChecker", "ContentPolicy": "inline { check }"}


def fig_send_ports():
    c = titled_n(1000, 700, "6.3", "One use case, its ports and two sets of adapters",
                 "sendMessage (services/chat/internal/application/send-message.ts) in production and in a unit test")
    c.card(95, 200, 150, 70, "postMessages", ["[adapter] handler"], "adapter", ts=16, ls=13)
    c.card(95, 390, 150, 90, "sendMessage", ["[use case]", "205 lines"], "usecase", ts=17, ls=13)
    c.edge("path", [(95, 236), (95, 342)])
    ports = [("ConversationRepository", "findById", "createConversationRepository (Postgres)"), ("MembershipRepository", "find", "createMembershipRepository (Postgres)"),
             ("MessageRepository", "send", "createMessageRepository (Postgres)"), ("BlockChecker", "blockedBetween", "createBlockChecker (Postgres)"),
             ("ContentPolicy", "check", "findTier1Term (moderation contract)"), ("MediaUrlSigner", "verify", "createMediaSignerFromEnv (S3)"),
             ("EventPublisher", "publish", "createEventPublisher (SNS)")]
    y = 120
    for i, (pn, meth, prod) in enumerate(ports):
        cy = y + i * 72
        c.card(350, cy, 210, 54, pn, [], "port", ts=15, ls=12)
        c.card(620, cy, 230, 54, prod.split(" (")[0], ["(" + prod.split(" (")[1] if " (" in prod else ""], "adapter", ts=13.5, ls=12)
        fk = FAKES[pn]
        c.card(880, cy, 210, 54, fk, [], "domain", ts=12.5, ls=11, tag_text="FAKE")
        c.edge("supply", [(527, cy), (455, cy)])
        c.edge("supply", [(810, cy), (755, cy)]) if False else None
        c.edge("supply", [(722, cy), (777, cy)]) if False else None
    # use case depends on ports (one bus)
    c.line([(170, 390), (240, 390), (240, 120), (245, 120)], "supply")
    for i in range(7):
        cy = 120 + i * 72
        c.line([(240, cy), (245, cy)], "supply")
    c.edge("supply", [(240, 390), (243, 390)]) if False else None
    c.finish(640,
             [("usecase", "use case", "USE CASE"), ("port", "port (interface)", "PORT"), ("adapter", "production adapter", "ADAPTER"), ("domain", "test double", "FAKE")],
             [("path", "calls"), ("supply", "depends on / implements")],
             "the same use case runs against Postgres and SNS or against in-memory fakes; it names none of them.")
    c.out_png("fig-ch06-send-ports.png")


def fig_ai_provider():
    c = titled_n(1000, 560, "6.4", "Open for extension: the AI provider seam",
                 "services/ai: use cases call TextProviderPort; the composition root picks the adapter once, at cold start")
    c.card(150, 200, 230, 80, "executeText", ["[use case] cache, quota,", "consent, then provider"], "usecase", ts=18, ls=13)
    c.card(450, 200, 200, 80, "TextProviderPort", ["generateText(params)"], "port", ts=17, ls=13)
    c.card(780, 130, 330, 70, "createTextAdapter", ["[adapter] OpenAI, adapters/outbound/openai"], "adapter", ts=17, ls=13)
    c.card(780, 270, 330, 70, "createGoogleTextAdapter", ["[adapter] Gemini, adapters/outbound/google"], "adapter", ts=17, ls=13)
    c.card(450, 400, 400, 80, "entrypoints/http/lambda.ts", ["[entrypoint] createProviderAdapters(AI_PROVIDER)", "the only place that names a vendor"], "entry", ts=17, ls=13)
    c.edge("supply", [(265, 200), (350, 200)])
    c.edge("supply", [(615, 130), (550, 190)]); c.edge("supply", [(615, 270), (550, 210)])
    c.edge("path", [(450, 360), (450, 242)]); c.label("path", 505, 300, "injects", plate=True, prefix=False)
    c.finish(470,
             [("usecase", "use case", "USE CASE"), ("port", "port", "PORT"), ("adapter", "adapter", "ADAPTER"), ("entry", "composition root", "ENTRYPOINT")],
             [("path", "wires"), ("supply", "depends on / implements")],
             "adding Google (commit a35e073) created 5 adapter files and still edited 6 use-case files, +37 and -24 lines.")
    c.out_png("fig-ch06-ai-provider.png")


def fig_isp():
    rows = list(csv.DictReader(open(DATA / "ch07-interfaces.csv")))
    allp = [r for r in rows if r["file"].endswith("internal/application/ports.ts")]
    ports = [r for r in allp if int(r["method_members"]) >= 1]
    n_records = len(allp) - len(ports)
    cnt = Counter(int(r["method_members"]) for r in ports)
    maxk = max(cnt)
    c = titled_n(1000, 600, "6.5", "Interface segregation: methods per port",
                 f"{len(ports)} port interfaces (at least one method) in the seven application/ports.ts files; {n_records} more interfaces there are data records")
    x0, y0, w, h = 110, 130, 800, 280
    ymax = max(cnt.values()) + 2
    c.raw(f'<path d="M{x0},{y0} L{x0},{y0 + h} L{x0 + w},{y0 + h}" fill="none" stroke="#263238" stroke-width="2"/>')
    for t in range(0, ymax + 1, 5):
        yy = y0 + h - h * t / ymax
        c.raw(f'<path d="M{x0 - 6},{yy} L{x0 + w},{yy}" stroke="#b0bec5" stroke-width="1" stroke-dasharray="2,5"/>')
        c.text(x0 - 12, yy + 5, str(t), 14, "normal", "end")
    bw = w / maxk
    for k in range(1, maxk + 1):
        n = cnt.get(k, 0)
        bh = h * n / ymax
        x = x0 + (k - 1) * bw + bw * 0.15
        c.raw(f'<rect x="{x}" y="{y0 + h - bh}" width="{bw * 0.7}" height="{bh}" fill="url(#p-queue)" stroke="#263238" stroke-width="2"/>' if n else "")
        c.text(x + bw * 0.35, y0 + h - bh - 8, str(n), 15, "bold")
        c.text(x + bw * 0.35, y0 + h + 22, str(k), 15)
    c.text(x0 + w / 2, y0 + h + 52, "method members in the interface", 15.5, "normal", "middle", "#455a64")
    c.text(30, y0 + h / 2, "", 12)
    c.raw(f'<text x="48" y="{y0 + h / 2}" font-size="15.5" fill="#455a64" text-anchor="middle" transform="rotate(-90 48 {y0 + h / 2})">interfaces</text>')
    big = sorted(ports, key=lambda r: -int(r["method_members"]))[:3]
    c.text(x0 + w - 10, y0 + 40, "widest: " + ", ".join(f"{r['interface']} ({r['method_members']})" for r in big), 14.5, "normal", "end", "#37474f", "italic")
    y = c.take(y0 + h + 100, f"{sum(v for k, v in cnt.items() if k <= 3)} of {len(ports)} ports have at most 3 methods, so most consumers depend on a few operations.")
    c.H = int(y + 30)
    c.out_png("fig-ch06-isp.png")


FIGS = {"layers": fig_layers, "matrix": fig_matrix, "send-ports": fig_send_ports, "ai-provider": fig_ai_provider, "isp": fig_isp}
if __name__ == "__main__":
    for k in (sys.argv[1:] or FIGS):
        FIGS[k]()
