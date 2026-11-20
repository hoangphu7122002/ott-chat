# Feature inventory (audit 2026-11-20, worktree ott-chat-report, HEAD 00e7ffb3)

Status: WEB = built + in web client; ADMIN = admin console; API = service/API only; NOT = not built.
Verified in services/*/internal/application, routes.ts, clients/web/src/modules, clients/admin/src/modules. Slide = s-number. Cac = s13-26, Thong = s27-35.
Caveat: saga queues, backup, calls, edge limits are "Terraform written, not applied" (refresh-facts); live state unverified. Marked "ring" below.

## A. Findings

### A1. NONE: built, no slide covers it
| Feature | Owner | Status | Evidence |
|---|---|---|---|
| Archive + mark unread (FR-2.11, D-171) | chat | WEB | ConversationRowMenu.tsx |
| Delete conversation from my list (FR-2.9, D-158) | chat | WEB | delete-conversation.ts |
| Friends-only 1-1 (FR-2.10, D-159) | chat | WEB | refuse-outside-friendship.ts |
| Group invite link (FR-2.12, D-176) | chat | WEB | group-invite.ts, GroupInviteSection.tsx |
| Poll (FR-5.17, D-179) | chat | WEB | vote-poll.ts, PollMessage.tsx (deck "poll" hits = relay polling) |
| Link preview (FR-5.16, D-178/180) | chat | WEB | LinkPreviewCard.tsx |
| Shared media: Photos / Files / Links (FR-5.15) | chat | WEB | ConversationInfoPage.tsx |
| In-conversation message search | chat | WEB | GET /conversations/:id/messages/search, ConversationSearch.tsx |
| Privacy toggles: read receipts, last seen (FR-3.9) | chat+identity | WEB | PrivacySection.tsx |
| People you may know (FR-1.15) | identity | WEB | suggest-people.ts |
| Friend QR add (FR-1.17, D-175) | identity | WEB | QrPage.tsx, /me/qr |
| User search (FR-1.5) | identity | WEB | search-users.ts |
| Superadmin + admin roles, role audit (FR-1.13) | identity | ADMIN | AdminsPage.tsx |
| Admin lock/unlock, admin deletes account (FR-1.11) | identity | ADMIN | UsersPage, AccountsPage |
| Theme light/dark, VI/EN, responsive | clients | WEB | none |

### A2. Partial: chip, screenshot or one word only
Password reset/change (s15 shows screens only); profile cover+crop (s17 image); voice, reactions, forward, edit (s22 chips); former-member window FR-4.5; multi-device FR-9.1/9.2 (s26 implied); rate limits (s18 line, s13 count); in-app notifications UI/unread badge; admin console (s32/s34/s46 pieces); clients: Android Capacitor + macOS Swift (s06/s07 tech only).

### A3. Stale/wrong in deck
| Slide | Problem |
|---|---|
| s49-roadmap-next | lists "message search" and "invite links" as next; both built |
| s13-requirements | says 75 FR; requirements.md now has more (FR-1.13-1.17, 2.9-2.12, 3.9, 4.5, 5.14-5.17, 10.4). Recount |
| s22-design-media | chips omit poll, link preview, gallery |

### A4. NOT built (never claim)
Email notification (FR-8.3: no email adapter in notification service); push / ring closed app (FR-14.6); group calls, screen share, call history screen; global full-text search across chats; 2FA, phone OTP, data export, disappearing/scheduled messages, E2EE; server-side mute suppression; invite join approval; WAF; auto failover/HA; Tauri desktop (no clients/desktop; macOS native Swift exists); iOS native dropped (PWA).

## B. Inventory (60 rows). Cov = covering slide, NONE = none, ~ = partial.
### Identity (identity, Supabase)
1 Email-first code sign-in, Google (FR-1.1/1.2) WEB s14,s15 | 2 Password sign-in/reset/change WEB s15~ | 3 Profile name/avatar WEB s17 | 4 Cover + crop (FR-1.16) WEB s17~ | 5 User search WEB NONE | 6 Friends, requests, remove WEB s16,s17 | 7 Block/unblock WEB s16,s20 | 8 People you may know WEB NONE | 9 Friend QR WEB NONE | 10 Privacy toggles WEB NONE | 11 Delete my account WEB s35 | 12 Deletion saga API(ring) s35 | 13 Roles/superadmin/audit ADMIN NONE | 14 Admin lock, admin delete ADMIN NONE
### Conversations (chat)
15 1-1 friends only WEB s16~ | 16 Groups, owner/member, add/remove/leave/transfer WEB s16 | 17 Rename, group avatar WEB s16~ | 18 Invite link WEB NONE | 19 Pin/mute conversation WEB s16 | 20 Archive/mark unread WEB NONE | 21 Delete from my list WEB NONE | 22 Join floor, former-member window API s16~ | 23 Info page + shared media WEB NONE | 24 In-chat search WEB NONE
### Messaging (chat, realtime)
25 Send, seq order, dedupe WEB s18 | 26 Real-time WebSocket WEB s19 | 27 History, /sync, IndexedDB WEB s26 | 28 Multi-device, shared read WEB s26~ | 29 Receipts Sent/Delivered/Seen WEB s20,s21 | 30 Typing, presence WEB s20 | 31 Text+emoji WEB s22 | 32 Image/video/doc upload WEB s22 | 33 Voice message WEB s22~ | 34 Reactions WEB s22~ | 35 Reply WEB s22,s23 | 36 Forward WEB s22~ | 37 Pin message WEB s22,s23 | 38 Edit 15 min WEB s22~ | 39 @mention WEB s22,s23 | 40 Retract WEB s26,s33 | 41 Poll WEB NONE | 42 Link preview WEB NONE | 43 Rate limits FR-11 WEB(ring edge) s18~ | 44 In-app notifications, unread WEB s18~,s39~ | 45 Email/push NOT
### Calls and AI
46 1-1 voice/video WEB(ring) s24,s25 | 47 Group calls NOT | 48 Translate WEB s27,s28 | 49 Summarise WEB s27,s28 | 50 @ottAI WEB s27 | 51 AI guard consent/quota/kill WEB s29
### Analytics, moderation, admin, platform
52 Stats round 1 ADMIN s30,s31 | 53 Stats round 2 ADMIN s31,s32 | 54 Auto-retract tier 1+2 API s33 | 55 Review approve/reject/restore ADMIN s33,s34 | 56 Admin console shell ADMIN s32~ | 57 Backups + Sydney restore API(ring) s41 | 58 Outbox/SNS/SQS/DLQ API s39 | 59 Theme, i18n, responsive WEB NONE | 60 Clients web PWA, Android, macOS WEB s06~

Counts: 60 rows; 58 built, 2 NOT (45, 47). NONE = 14 rows (5,8,9,10,13,14,18,20,21,23,24,41,42,59). Partial = 14 (2,4,15,17,22,28,33,34,36,38,43,44,56,60). Fully covered = 30.

## C. Single all-features slide (proposed)
Title "Everything ott-chat does". 4x2 tile grid, 16:9. Tile header = group + owner service; 6 chips of 2-4 words, >=14 px. Marker: dot = built and live; ring = built, Terraform not applied; cross = not built (grey). Footer: "58 built, 2 not (push, group calls)" + strip "Theme, VI/EN, responsive, web PWA, Android, macOS". Cac reads tiles 1-4, Thong 5-8, 30 s. Also fix s49 and recount s13.

| Tile | Owner | Chips |
|---|---|---|
| 1 Accounts | identity, Supabase | Email code sign-in (dot); Google sign-in (dot); Password reset (dot); Profile + cover (dot); Privacy toggles (dot); Delete account (ring) |
| 2 Friends | identity | Friend requests (dot); Block / unblock (dot); People you may know (dot); QR add friend (dot); User search (dot); Friends-only DMs (dot) |
| 3 Conversations | chat | Groups + roles (dot); Invite link (dot); Pin / mute (dot); Archive / unread (dot); Delete from list (dot); Shared media (dot) |
| 4 Messages | chat | Text + emoji (dot); Image video file (dot); Voice message (dot); Reactions (dot); Reply / forward (dot); Edit / retract (dot) |
| 5 Rich + live | chat, realtime | Pin message (dot); @mention (dot); Poll (dot); Link preview (dot); In-chat search (dot); Typing + presence (dot) |
| 6 Delivery | chat, realtime | Real-time push (dot); Sent/Delivered/Seen (dot); Offline /sync (dot); Multi-device (dot); Unread badges (dot); Email / push (cross) |
| 7 Calls + AI | chat-ws, ai | 1-1 voice/video (ring); Group calls (cross); Translate (dot); Summarise (dot); @ottAI (dot); AI quota guard (dot) |
| 8 Admin + safety | analytics, moderation, admin | Dashboard + 11 stats (dot); Auto-retract (dot); Review + restore (dot); Roles + lock (dot); Rate limits (ring); Daily backups (ring) |
