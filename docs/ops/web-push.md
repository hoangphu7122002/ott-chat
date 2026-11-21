# Web Push (iPhone Home Screen app and browsers) — keys, deploy, test

FR-8.6 · [D-191](../decisions.md) (types and switches: FR-8.7, [D-193](../decisions.md)). A notification for a new message while the web app is **closed**:
on an iPhone from the Home Screen app (iOS 16.4+, [D-188](../decisions.md)), and in desktop or Android
browsers. **Free**: Web Push needs no account and no card. Everything in the repo works **before** you do
any of this: with no key pair in SSM the sender sends nothing and nothing fails, and with no public key in
the build Settings does not show the switch. These steps switch it on.

A dismissible **"Enable notifications?"** banner above the panes ([D-192](../decisions.md)) runs the same enable flow as the Settings switch; it shows only while the permission is undecided and the browser is not subscribed, never in an iPhone Safari tab, and "Not now" hides it for 7 days (`localStorage` `ott.pushBanner.dismissedAt`).

```
person A sends ──▶ chat ──▶ SNS ──▶ notification Lambda ──▶ has A's recipient a socket open?   yes: stop
                    │                    │                        no ▼
        pushAudienceIds: members − sender − muted − blocked        per device:  FCM (Android app)
                                                                              Web Push (browser / iPhone PWA)
```

Web Push is the **second provider of the D-189 channel**: same rules, same payload, same `devices` table
(`provider = 'webpush'`). The Android app keeps FCM; the web build never uses it there.

You do three things by hand: **generate and store the key pair** (§1), **apply + deploy** (§2), and
**build the web app with the public key** (§3). Then test (§4–5).

## 1. Generate the VAPID key pair and store it in SSM

A VAPID key pair (RFC 8292) is a P-256 key the server signs with so a push service knows who is pushing.
Generate **once**; the same pair serves every environment you give it to.

```bash
./scripts/gen-vapid.sh          # prints a public and a private key; writes NOTHING anywhere
```

Store them yourself (the parent / whoever has AWS access). The private key is a secret: paste it into the
prompt, not into a file, not into `.env`, not into chat:

```bash
export AWS_PROFILE=workflow-agent-810            # docs/ops/aws-account.md  (region ap-southeast-1)

read -rs PRIV                                    # paste the PRIVATE key, press Enter (nothing is shown)
aws ssm put-parameter --name /ott-chat/dev/vapid-private --type SecureString --value "$PRIV"
unset PRIV

aws ssm put-parameter --name /ott-chat/dev/vapid-public --type String \
  --value '<the PUBLIC key the script printed>'

# prove both are there without printing the private one
aws ssm get-parameter --name /ott-chat/dev/vapid-public  --query Parameter.Value --output text
aws ssm get-parameter --name /ott-chat/dev/vapid-private --query Parameter.Type  --output text   # SecureString
```

`put-parameter` without `--overwrite` refuses to replace an existing pair on purpose.

**Rotating** (a new pair over an old one, `--overwrite`) **silences every existing subscription**: a
browser subscription is bound to the public key it was made with, and the push service refuses the new
signature (403). Everyone has to switch the notification off and on again in Settings. Do not rotate
unless the private key leaked.

## 2. Apply and deploy (by hand, [D-70](../decisions.md))

Nothing here was applied by the change that added it.

```bash
# 1. the schema (adds provider/endpoint/p256dh/auth/user_agent to notification.devices)
make db-migrate-cloud            # dev; AWS_PROFILE set

# 2. infrastructure: read both plan lines, then apply
cd terraform/live/dev && terraform plan
#   expect: the notification consumer's role policy gains ssm:GetParameter on
#   <prefix>/vapid-public and <prefix>/vapid-private; its environment gains VAPID_SUBJECT.
#   Nothing else. A new resource, a VPC, a NAT or an endpoint here is wrong (AGENTS rule 1).
terraform apply

# 3. code: BOTH entrypoints of notification. A Terraform change to a function's role or
#    environment reaches the running `live` alias only with the next deploy.
make deploy-service SERVICE=notification ENTRYPOINT=sqs    # the sender
make deploy-service SERVICE=notification ENTRYPOINT=http   # POST/DELETE /devices (web subscriptions)
```

`VAPID_SUBJECT` (`https://chat.phufamily.com`) is the contact a push service may use to reach the operator.
Apple's service rejects a push without one. It is the only new environment variable (~30 bytes against the
4 KB Lambda budget); the keys are found through the existing `FCM_SSM_PREFIX` pointer.

## 3. Build the web app with the public key

`scripts/deploy-web.sh` reads `/ott-chat/<env>/vapid-public` from SSM at build time and passes it to Vite
as `VITE_VAPID_PUBLIC_KEY`. The key is public by design (it ships inside the bundle). If the parameter is
missing the script says so and builds **without** Web Push; the Settings switch is then not drawn.

```bash
./scripts/deploy-web.sh dev        # or the deploy-dev workflow's web job
```

The script also uploads `sw.js` with `Cache-Control: no-cache`, so a fix to the service worker reaches
phones on the next open. After a rotation (§1) redeploy the web app too.

## 4. Check it works at all

```bash
# the sender found its keys (run a push, then look):
aws logs tail /aws/lambda/ott-events-dev-notification --since 5m | grep -i "push:"
```

| log line | meaning |
|---|---|
| `push: no VAPID keys configured, sending no web push` | the parameters are missing, or the role cannot read them (§1, §2) |
| `push: VAPID_SUBJECT is missing or not a mailto:/https: URL` | the environment has no valid `VAPID_SUBJECT` (§2 apply + deploy) |
| `push: the VAPID keys are not a P-256 key pair` | a parameter holds something other than what `gen-vapid.sh` printed |
| `push: a push service refused a web push (403)` | the public key in the **build** differs from the pair in SSM (rotated, or the build is older), or Apple rejected the JWT: redeploy the web app and re-subscribe |
| `push: a push service refused a web push (400)` | a payload or header problem: open an issue with the line; **no device is retired for it** |
| `(413)` | payload too large: the cap is 3.5 KB and a message is under 1 KB, so this is a bug |
| a device row gets `deleted_at` right after a send | the push service said 404/410: the person uninstalled, revoked, or the subscription expired. Correct |

## 5. Test checklist (a real iPhone, and desktop Chrome)

Automated tests prove the sender (VAPID signature, RFC 8291 test vector, status mapping), the allow-list,
the repository and the service worker handlers in a sandbox. **They cannot prove a phone buzzes.** Do this
by hand after the deploy.

### Desktop Chrome (the quick one)

1. Open the deployed site, sign in as **user A**. Settings → Notifications: a **Push notifications**
   switch is under *Desktop and background notifications*. (Not there: the build has no public key, §3.)
2. Turn it on. Chrome asks for permission **now, not before**. Allow. The status says *On*.
3. Check the database: one `notification.devices` row, `provider = 'webpush'`, your user, an `endpoint`
   starting `https://fcm.googleapis.com/`.
4. **Close the tab** (and the window; Chrome may stay in the background, that is fine). From another
   browser or phone, sign in as **user B** and message A. A notification appears within seconds:
   B's name, the message text, tag per conversation. Send a second message: it replaces the first.
5. Click it. The site opens (or the open tab is focused) on that conversation.
6. **No double:** open the site again, leave a conversation list visible, have B message A. There is no OS
   notification while the window is visible (the page already shows it). Switch to another tab and
   message again: with *Desktop and background notifications* on, you get one notification (the page's),
   not two.
7. **Rules:** mute the conversation → no notification. A blocks B → none. A's own message → none.
8. Turn the switch **off**: the row has `deleted_at` set, and a message produces nothing.
9. Turn it on again, then **sign out**: the row is soft-deleted and a message produces nothing.
10. Deny test: in Chrome site settings set Notifications to *Block*, reload: the row says *Blocked by your
    browser* and the switch is inert.

### iPhone (iOS 16.4 or later; this is the one that matters)

1. In **Safari** (not Chrome, not an in-app browser) open the site. Settings: the **Push notifications**
   row says *On iPhone, notifications work only from the Home Screen* and has nothing to tap. Good.
2. Share → **Add to Home Screen** (the install guide row above it walks through it). Open **ott chat from
   the new icon**, sign in.
3. Settings → turn **Push notifications** on. iOS asks for permission **after your tap**. Allow.
4. **Swipe the app away** (app switcher). From another account message this one. A notification arrives on
   the lock screen: the sender's name and the message. Tap it: the app opens on that conversation.
5. Lock the phone and repeat; try Low Power Mode and a Focus mode too, to see what delays it.
6. Sign out in the app, message again: nothing arrives.

### Known iOS limits (they are Apple's, not bugs)

- **Permission only after a tap**, in the Home Screen app. There is no way to ask on load, and a Safari
  tab has no push at all: that is why the row says to install first.
- **Home Screen only.** Not Safari tabs, not Chrome or Firefox on iPhone, not in-app browsers.
- **Delivery can be delayed or coalesced.** iOS may hold pushes under Low Power Mode, Focus or poor
  connectivity; Web Push has no delivery guarantee. We send `Urgency: high`, TTL one day.
- **Safari may revoke the permission** of a site whose pushes do not result in a visible notification.
  The service worker therefore shows a notification for every push it receives, **except** while one of
  its windows is visible (to avoid showing what the page already shows). The server sends nothing to a
  person with an open socket, so that skip is the rare overlap. If a phone stops receiving pushes after
  a while, switch the row off and on again (that re-subscribes) before suspecting the server.
- **No sound, badge or vibration control** from the site; iOS decides.
- Removing the app from the Home Screen deletes the subscription; the server learns it on the next push
  (410) and retires the row.

## Push types and switches (D-193)

The browser and the iPhone Home Screen app get the same types as the Android app (message, mention, friend
request, added to a group, reaction), decided by the same per-person switches (Settings → Notification types,
stored on the server, so one choice covers every device). Nothing to configure: no new key, parameter or
environment variable. The deploy for the types is the list in
[`android-push-firebase.md`](android-push-firebase.md) §3 ("Push types, switches and channels"); the web bundle
(`make deploy-web`) carries the Settings section and the new `sw.js`.

What the service worker does with each type (`public/sw.js`): shows the title and body the server worded, under
the payload's `tag` with `renotify` (message: the conversation; mention: `mention:<conversation>`; reaction:
`reaction:<message>`; friend request: `friend-request:<request>`; group: `group:<conversation>`), skips only while
one of its windows is visible, and on a tap opens `/c/<conversation>`, or `/contacts/requests` for a friend request
(a fixed path set by the worker, never one taken from the payload). The Web Push `Topic` is the same tag (a bare
UUID's 32 hex digits, anything else hashed to 32 base64url characters), so a service holding an undelivered push
replaces it with the newer one.

Checks (desktop Chrome and the iPhone Home Screen app, with the tab closed or in the background):
a mention in a group you muted arrives; a friend request opens the requests screen on tap; *Hide message content*
turns the body into "New message"; *Reactions* is silent until switched on; two quick messages in one chat leave one
notification.

## What is deliberately not here

- **An incoming-call ring** (phase C, FR-14.6): `PushPayload` has a `call` member and the sender refuses it.
- **A server-side "send me a test push"** button: step 4 above is the test.
- **A per-user rate counter** on `POST /devices`: the cap of 10 live devices per user is the bound, and the
  edge throttle covers floods.
- **The `web-push` npm package**: not needed, see [D-191](../decisions.md) §4.
