"""Chapter 12 figures (clients and UX), servant-thesis kit look.

Run:  python3 report/scripts/ch12_figs.py        Out: report/figures/fig-ch12-*.png
Facts: report/qa/12-factcheck.md. Screen maps follow clients/web/src/routes/router.tsx, clients/admin/src/App.tsx and
AdminLayout.tsx; the send flow follows clients/web/src/modules/chat/hooks/useSendMessage.ts and model/merge.ts.
"""
from __future__ import annotations

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from _kit11_13 import Fig  # noqa: E402


def fig_clients():
    c = Fig(1000, 820)
    c.title("12-1 · Four clients, one API", "three share one React codebase; macOS is a separate Swift app; every business call goes to the same /api/v1")
    c.card(150, 160, 250, 100, "web", ["React 19, Vite, Tailwind", "chat.phufamily.com"], "service", tag_text="BROWSER")
    c.card(450, 160, 250, 100, "admin", ["React, own CloudFront", "admin.chat.phufamily.com"], "service", tag_text="BROWSER")
    c.card(800, 160, 250, 100, "Android", ["Capacitor 8 WebView", "appId vn.phufamily.ottchat"], "service", tag_text="APK")
    c.card(150, 330, 250, 84, "macOS", ["SwiftUI, SwiftPM", "OttApp, OttAdmin"], "external", tag_text="SWIFT")
    c.card(500, 480, 300, 80, "CloudFront", ["/*  /api/v1/*  /uploads/*"], "managed", tag_text="CONFIG")
    c.card(880, 480, 200, 80, "API Gateway", ["WebSocket"], "managed", tag_text="CONFIG")
    c.card(500, 620, 300, 80, "HTTP API, Lambda services", ["identity, chat, analytics, ai"], "service", tag_text="BACKEND")
    c.arrow("supply", [(740, 212), (740, 252), (230, 252), (230, 212)])
    c.note(600, 276, "wraps the built web bundle (no server.url)", 15.5)
    c.arrow("path", [(120, 212), (120, 290), (400, 290), (400, 440)])
    c.arrow("path", [(450, 212), (450, 440)])
    c.arrow("path", [(780, 212), (780, 330), (600, 330), (600, 440)])
    c.arrow("path", [(150, 372), (150, 480), (350, 480)])
    c.arrow("path", [(500, 520), (500, 580)])
    c.arrow("learn", [(860, 212), (860, 440)])
    c.note(690, 372, "https://localhost needs CORS (D-127)", 15)
    c.note(930, 330, "live delivery;", 15)
    c.note(930, 350, "token in the URL", 15)
    end = c.legend2(690, [("service", "client we wrote", "BROWSER"), ("external", "native client", "SWIFT"), ("managed", "AWS setting", "CONFIG")],
                    [("path", "HTTPS call to /api/v1"), ("supply", "wraps"), ("learn", "direct WebSocket")],
                    "the web bundle is built once and reused by the browser and by Android; only the shell around it differs.")
    c.H = end + 30
    c.out_png("fig-ch12-clients.png")


def terminal(c, cx, cy, w, h, text):
    c.rect(cx - w / 2, cy - h / 2, w, h, fill="#eceff1", stroke="#455a64", sw=1.8, rx=h / 2)
    c.text(cx, cy + 5, text, 16)


def screen(c, cx, cy, w, h, title, lines=(), tag="SCREEN"):
    c.card(cx, cy, w, h, title, lines, "service", tag_text=tag, ts=17, ls=15)


def fig_web_map():
    c = Fig(1000, 900)
    c.title("12-2 · Web: user flow and screen map", "routes of clients/web on main; the shell shows a left rail at 768 px and wider, a bottom bar below")
    terminal(c, 90, 170, 130, 50, "open app")
    c.diamond(270, 170, 170, 100, "signed in?")
    c.arrow("path", [(155, 170), (185, 170)])
    screen(c, 270, 340, 230, 92, "Sign in", ["password, email code,", "Google, reset password"])
    c.arrow("learn", [(270, 220), (270, 294)])
    c.note(300, 262, "no", 15)
    c.arrow("path", [(355, 160), (452, 160)])
    c.note(395, 146, "yes", 15)
    c.arrow("path", [(385, 340), (410, 340), (410, 200), (452, 200)])
    c.group(420, 110, 975, 560, "shell: left rail (768 px and wider) or bottom bar")
    for x, t, r in [(510, "Chats", "/"), (640, "Contacts", "/contacts"), (770, "Statistics", "/statistics"), (905, "Profile", "/profile")]:
        screen(c, x, 180, 118, 74, t, [r])
    screen(c, 510, 330, 150, 80, "Thread", ["/c/:id"])
    screen(c, 510, 470, 150, 80, "Info drawer", ["/c/:id/info"])
    screen(c, 700, 330, 140, 80, "Person", ["/u/:id"])
    screen(c, 860, 330, 130, 80, "Friend req.", ["/friend-requests"])
    terminal(c, 905, 470, 120, 56, "sign out")
    c.arrow("path", [(510, 218), (510, 290)])
    c.arrow("path", [(510, 370), (510, 430)])
    c.arrow("path", [(660, 218), (700, 290)])
    c.arrow("path", [(690, 218), (850, 290)])
    c.arrow("path", [(630, 330), (585, 330)])
    c.note(608, 276, "message", 14)
    c.arrow("path", [(950, 218), (950, 440)])
    c.arrow("learn", [(905, 498), (905, 595), (270, 595), (270, 388)])
    c.note(600, 590, "session ends: back to Sign in", 15)
    end = c.legend2(640, [("client", "entry or exit", "ENTRY"), ("service", "screen", "SCREEN")],
                    [("path", "navigates to"), ("learn", "no, or the session ends")],
                    "eight routes hold the whole app: the shell keeps Chats, Contacts, Statistics and Profile one tap apart.")
    c.H = end + 30
    c.out_png("fig-ch12-web-map.png")


def fig_admin_map():
    c = Fig(1000, 860)
    c.title("12-3 · Admin: access gate and screens", "the app shows nothing until GET /admin/me says admin; moderation is a read-only log on main")
    terminal(c, 90, 170, 130, 50, "open admin")
    c.diamond(300, 170, 190, 110, "session\nstored?")
    c.arrow("path", [(155, 170), (205, 170)])
    screen(c, 300, 350, 200, 80, "Sign in", ["Supabase only"])
    c.arrow("learn", [(300, 225), (300, 310)])
    c.note(330, 268, "no", 15)
    c.diamond(590, 170, 210, 120, "GET /admin/me\nis it 200?")
    c.arrow("path", [(395, 170), (485, 170)])
    c.note(440, 150, "yes", 15)
    c.arrow("path", [(400, 350), (440, 350), (440, 190), (485, 190)])
    screen(c, 860, 170, 190, 80, "Not an admin", ["403: sign out only"])
    c.arrow("learn", [(695, 170), (765, 170)])
    c.note(730, 150, "403", 15)
    screen(c, 860, 330, 190, 80, "Check failed", ["retry"])
    c.arrow("learn", [(650, 196), (650, 330), (765, 330)])
    c.note(710, 312, "error", 15)
    c.group(60, 450, 960, 640, "admin layout: four tabs (clients/admin AdminLayout)")
    for x, t, l in [(190, "Dashboard", ["six system figures"]), (400, "Users", ["activity by user"]), (610, "Accounts", ["search, lock, unlock"]), (820, "Moderation", ["retraction log, read-only"])]:
        screen(c, x, 545, 190, 90, t, l)
    c.arrow("path", [(590, 230), (590, 450)])
    c.note(660, 400, "yes: admin", 15)
    end = c.legend2(670, [("client", "entry", "ENTRY"), ("service", "screen", "SCREEN")],
                    [("path", "navigates to"), ("learn", "no, or an error")],
                    "a non-admin account never sees data: the gate is one request, and the server answers 403 on every admin route as well.")
    c.H = end + 30
    c.out_png("fig-ch12-admin-map.png")


def fig_send_flow():
    c = Fig(1000, 900)
    c.title("12-4 · Sending a message in the web client", "the screen shows the message at once; order and duplicates are settled by one pure function (model/merge.ts)")

    def step(cx, cy, w, h, t, l):
        screen(c, cx, cy, w, h, t, l, tag="STEP")

    terminal(c, 120, 160, 150, 50, "user sends")
    step(340, 160, 220, 86, "Draw as sending", ["new clientMsgId", "no seq yet"])
    step(590, 160, 210, 86, "Queue", ["one lane per", "conversation"])
    step(850, 160, 200, 86, "POST message", ["same id on retry"])
    c.arrow("path", [(195, 160), (230, 160)])
    c.arrow("path", [(450, 160), (485, 160)])
    c.arrow("path", [(695, 160), (750, 160)])
    c.diamond(850, 330, 190, 110, "acknowledged?")
    c.arrow("path", [(850, 203), (850, 275)])
    step(590, 330, 220, 90, "Merge by seq", ["sent copy replaces", "the sending copy"])
    c.arrow("path", [(755, 330), (700, 330)])
    c.note(727, 312, "yes", 15)
    step(850, 500, 220, 90, "Mark failed", ["Retry resends the", "same clientMsgId"])
    c.arrow("learn", [(850, 385), (850, 455)])
    c.note(880, 420, "no", 15)
    c.arrow("learn", [(960, 500), (972, 500), (972, 110), (880, 110), (880, 117)])
    step(340, 330, 220, 90, "Message list", ["sorted by seq", "one copy per message"])
    c.arrow("path", [(480, 330), (450, 330)])
    c.text(44, 440, "Other paths into the same list", 17, "bold", "start", "#455a64")
    step(200, 540, 230, 86, "Socket frame", ["message from another", "device or user"])
    step(200, 680, 230, 86, "Reconnect", ["GET /sync?since=seq", "fills what was missed"])
    c.arrow("path", [(315, 540), (340, 540), (340, 378)])
    c.arrow("path", [(315, 680), (400, 680), (400, 378)])
    end = c.legend2(760, [("client", "start", "ENTRY"), ("service", "step in the client", "STEP")],
                    [("path", "next step"), ("learn", "failure or retry")],
                    "a typed order of 1, 2, 3 stays 1, 2, 3 because the queue sends one message at a time (fix of QA BUG-2).")
    c.H = end + 30
    c.out_png("fig-ch12-send-flow.png")


def fig_wireframe():
    c = Fig(1000, 700)
    c.title("12-5 · One layout, two shapes", "the breakpoint is 768 px (--breakpoint-panes in styles/index.css); the thread pane is hidden below it until a chat is open")
    # desktop wireframe
    c.text(44, 120, "768 px and wider", 18, "bold", "start", "#455a64")
    c.rect(44, 140, 520, 330, fill="#ffffff", sw=2.4, rx=6)
    c.rect(44, 140, 56, 330, fill="#eceff1", rx=0)
    for i, t in enumerate(["Chats", "People", "Stats", "Me"]):
        c.text(72, 190 + i * 52, t, 13)
    c.rect(100, 140, 170, 330, fill="#f7f8fa", sw=1.6)
    c.text(185, 175, "conversation list", 15)
    for i in range(5):
        c.rect(112, 200 + i * 52, 146, 38, fill="#ffffff", sw=1.2, rx=4)
    c.rect(270, 140, 294, 330, fill="#e8eef7", sw=1.6)
    c.text(417, 175, "thread", 15)
    c.rect(284, 200, 150, 36, fill="#ffffff", sw=1.2, rx=10)
    c.rect(400, 250, 150, 36, fill="#cfe0ff", sw=1.2, rx=10)
    c.rect(284, 420, 266, 34, fill="#ffffff", sw=1.4, rx=17)
    c.text(417, 442, "composer", 13)
    c.note(300, 500, "left rail, list and thread side by side", 15.5)
    # phone wireframes
    c.text(600, 120, "below 768 px", 18, "bold", "start", "#455a64")
    c.rect(600, 140, 160, 330, fill="#ffffff", sw=2.4, rx=14)
    c.text(680, 175, "list", 15)
    for i in range(4):
        c.rect(612, 195 + i * 50, 136, 36, fill="#ffffff", sw=1.2, rx=4)
    c.rect(600, 420, 160, 50, fill="#eceff1", sw=1.6, rx=0)
    c.text(680, 450, "Chats People Stats Me", 11.5)
    c.rect(790, 140, 160, 330, fill="#e8eef7", sw=2.4, rx=14)
    c.text(870, 175, "thread", 15)
    c.rect(802, 195, 100, 34, fill="#ffffff", sw=1.2, rx=10)
    c.rect(850, 240, 90, 34, fill="#cfe0ff", sw=1.2, rx=10)
    c.rect(802, 425, 136, 32, fill="#ffffff", sw=1.4, rx=16)
    c.text(870, 446, "composer", 12)
    c.arrow("path", [(764, 300), (788, 300)])
    c.note(775, 500, "one pane at a time; Back returns to the list", 15.5)
    c.note(500, 560, "At 390, 767, 768 and 1440 px the UI evaluation found no horizontal scroll (docs/ui-redesign/EVAL.md).", 15)
    end = c.legend2(600, [("service", "screen area", "PANE")],
                    [("path", "tap a conversation")],
                    "the same components serve phone and desktop; one CSS variable decides where the second pane appears.")
    c.H = end + 30
    c.out_png("fig-ch12-wireframe.png")


if __name__ == "__main__":
    fig_clients()
    fig_web_map()
    fig_admin_map()
    fig_send_flow()
    fig_wireframe()
