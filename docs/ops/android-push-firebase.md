# Android push notifications (Firebase Cloud Messaging) — setup, deploy, test

FR-8.5 · [D-189](../decisions.md). A phone notification for a new message while the Android app is
closed. **Free** (Firebase Spark plan, no card). Everything in the repo works **before** you do any
of this: with no key in SSM the sender sends nothing and nothing fails, and the Android build does
not need `google-services.json`. These steps switch it on.

```
person A sends ──▶ chat ──▶ SNS ──▶ notification Lambda ──▶ has A's recipient a socket open?   yes: stop
                    │                    │                        no ▼
        pushAudienceIds: members − sender − muted − blocked        FCM HTTP v1 ──▶ the phone (app closed)
```

You do three things by hand: **create the Firebase project** (§1), **store the key in SSM** (§2),
and **apply + deploy** (§3). Then test (§4).

## 1. Create the Firebase project (about 5 minutes, no card)

1. Open <https://console.firebase.google.com> and sign in with the Google account that should own it.
2. Click **Create a project** (or **Add project**).
3. Name it `ott-chat` (any name; Firebase appends a suffix to the project id). **Continue**.
4. **Google Analytics:** switch the toggle **off** (not needed, and it adds a consent screen). **Create project**, wait, **Continue**.
5. **Check the plan is Spark.** Bottom-left of the console, under the project name, it must read
   **Spark · No-cost $0/month**. Never click **Upgrade**: nothing here needs Blaze, and Cloud
   Messaging is free on Spark. If a billing prompt ever appears, close it.
6. **Add the Android app.** On *Project Overview* click the **Android icon** (or **+ Add app** → Android).
   - **Android package name:** `vn.phufamily.ottchat` — exactly this; it must equal `applicationId`
     in `clients/mobile/android/app/build.gradle`. A different value makes every push fail with `SENDER_ID_MISMATCH`.
   - **App nickname:** `ott chat` (optional). **Debug signing certificate SHA-1:** leave empty (FCM does not need it).
   - **Register app**.
7. **Download google-services.json** and put it at:

   ```
   clients/mobile/android/app/google-services.json
   ```

   It is git-ignored on purpose. Click **Next**, **Next**, **Continue to console**: skip the "add the
   SDK" steps, Capacitor already did it.
8. **Check the Cloud Messaging API.** Click the gear → **Project settings** → **Cloud Messaging** tab.
   *Firebase Cloud Messaging API (V1)* must say **Enabled**. If it says Disabled: **⋮** →
   **Manage API in Google Cloud Console** → **Enable**. (Ignore the *Cloud Messaging API (Legacy)* /
   "Server key": it is retired and this system does not use it.)
9. **Generate the service-account key.** Gear → **Project settings** → **Service accounts** tab →
   **Generate new private key** → **Generate key**. A file like
   `ott-chat-xxxxx-firebase-adminsdk-xxxxx-xxxxxxxxxx.json` downloads. **It is a secret**: anyone holding
   it can send push as this project. Do not commit it, paste it into chat or put it in `.env`.

## 2. Store the key in SSM (the parent / whoever has AWS access)

The notification Lambda reads it at run time from `/ott-chat/dev/fcm-service-account-json`; Terraform
never sees the value (rule 4, [D-189](../decisions.md)).

```bash
export AWS_PROFILE=workflow-agent-810            # docs/ops/aws-account.md  (region ap-southeast-1)
aws ssm put-parameter \
  --name /ott-chat/dev/fcm-service-account-json \
  --type SecureString --overwrite \
  --value file:///absolute/path/to/ott-chat-xxxxx-firebase-adminsdk-xxxxx.json

# prove it is there without printing it
aws ssm get-parameter --name /ott-chat/dev/fcm-service-account-json --with-decryption \
  --query 'Parameter.Value' --output text | node -e \
  'const k=JSON.parse(require("fs").readFileSync(0,"utf8"));console.log(k.project_id,k.client_email)'

rm /absolute/path/to/ott-chat-xxxxx-firebase-adminsdk-xxxxx.json     # nothing else needs the file
```

A service-account key is about 2.4 KB; a standard parameter holds 4 KB. (If Google ever grows it past that, add `--tier Advanced`.)
The function caches the value for 5 minutes, so **rotating** it (Firebase console → Service accounts →
generate a new key, `put-parameter --overwrite`, then delete the old key under *Manage service account
permissions* → *Keys*) needs no redeploy.

## 3. Apply and deploy (a human, by hand — D-70)

Written in this PR, **not applied**: `terraform/live/dev/push.tf`, the `notification` entry in
`services.tf` (`POST/DELETE /api/v1/devices`), the `POST /api/v1/devices` throttle in `config/limits`.
Read the plan; expect: one new Lambda + role + alarm + routes + integration for `ott-notification-dev`, the
notification consumer's environment gaining `FCM_SSM_PREFIX` and `CONNECTIONS_TABLE`, and its role gaining
`ssm:GetParameter` on that one parameter and `dynamodb:Query` on `ott-connections-dev/index/userId-index`.

```bash
export AWS_PROFILE=workflow-agent-810
terraform -chdir=terraform/live/dev plan
terraform -chdir=terraform/live/dev apply

make db-migrate-cloud                                   # notification.devices (schema first)
make deploy-service SERVICE=notification ENTRYPOINT=sqs # the sender
make deploy-service SERVICE=notification ENTRYPOINT=http   # POST/DELETE /devices
make deploy-service SERVICE=chat                        # adds pushAudienceIds to MessageSent
make deploy-service SERVICE=chat ENTRYPOINT=ws
make deploy-service SERVICE=chat ENTRYPOINT=sqs
make deploy-web                                         # the web bundle (Settings row)
make mobile-publish-apk                                 # the APK, built WITH google-services.json
```

A Terraform change to a function's environment or role reaches the running `live` alias only with the
next deploy (the **deploying** skill), which is why both notification entrypoints are deployed.
Chat first or last does not matter: an event without `pushAudienceIds` simply pushes nothing.

`make mobile-publish-apk` builds on your machine, so `clients/mobile/android/app/google-services.json`
must be there. Without it the APK builds and chat works, but registering for push fails at run time and
Settings → Push notifications cannot be switched on.

## 4. Test it

You need two accounts: **A** on the phone, **B** on the web.

1. Install the new APK on the phone, sign in as **A**. Android 13+ asks **Allow ott chat to send you
   notifications?** → **Allow**. (Declined? Settings → Push notifications says *Blocked by Android* and
   where to change it: Android Settings → Apps → ott chat → Notifications.)
2. Check the device registered (the notification database URL is in SSM `/ott-chat/dev/neon/notification-database-url-direct`):

   ```bash
   psql "$(aws ssm get-parameter --name /ott-chat/dev/neon/notification-database-url-direct \
          --with-decryption --query Parameter.Value --output text)" -c \
     "select left(token,12) tok, platform, app_version, last_seen_at from notification.devices where deleted_at is null order by last_seen_at desc limit 5"
   ```
3. **Close the app completely**: Recents → swipe it away (or `adb shell am force-stop vn.phufamily.ottchat`).
   **Wait 2 minutes.** The app's socket is only treated as closed once its last heartbeat is 2 minutes old
   ([D-189](../decisions.md) §5); testing sooner is the usual reason "nothing arrived".
4. As **B**, on the web, send **A** a message (a direct chat with A, or a group A has not muted).
5. The phone shows a notification titled with B's name, the message as the body. Tap it: the app opens
   that conversation. Send three more: they collapse into one notification (one per conversation).

Also worth trying: mute the conversation as A → no notification; block B → none; keep the app open → none
(Android does not show it in the foreground); sign out → B's next message does not ring this phone;
Settings → Push notifications off → none.

### When nothing arrives

```bash
aws logs tail /aws/lambda/ott-events-dev-notification --since 15m --follow
```

| Log line | Meaning |
|---|---|
| `push: no FCM credentials configured, sending nothing` | §2 not done, or the parameter name/region is wrong |
| `push: the FCM credentials are not a service-account key` | the parameter holds something else (the `google-services.json`? that is the wrong file) |
| `push: Google refused the service-account key (400/401)` | the key was deleted or revoked: generate a new one |
| `push: FCM refused a message (403 PERMISSION_DENIED)` | the *Firebase Cloud Messaging API (V1)* is disabled for the project (§1 step 8) |
| `push: FCM refused a message (400 INVALID_ARGUMENT)` | a payload problem: open an issue with the log line; **no device is retired for it** |
| the device row has `deleted_at` set right after a send | FCM said `UNREGISTERED` / `SENDER_ID_MISMATCH`: the `google-services.json` in the APK is from a different Firebase project than the key in SSM |
| no log line at all, row exists, app was closed > 2 min | the event had no `pushAudienceIds` (chat not redeployed), the conversation is muted, or a block exists |

On the phone, `adb logcat | grep -i -E "firebase|fcm|PushNotifications"` shows registration errors
(`Default FirebaseApp is not initialized` = built without `google-services.json`).

## What is deliberately not here

- **An incoming-call ring** (phase C, FR-14.6): `PushPayload` has a `call` member and the sender refuses it.
- **iPhone and browsers**: Web Push, the second provider ([D-191](../decisions.md), [`web-push.md`](web-push.md)). **Email** (FR-8.3).
- **A preview-privacy setting**: none exists, so the body is always the preview (100 characters). When one does,
  `buildMessagePush({ showPreview })` already takes it and falls back to `New message`.
- **A per-user rate counter** on `POST /devices`: the cap of 10 live devices per user is the bound, and
  the edge throttle (5/s) covers floods.
