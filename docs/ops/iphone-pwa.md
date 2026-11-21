# iPhone (PWA) manual test checklist

iPhone is a PWA, not a native app (D-188). No automated test reaches a real iPhone, so this is the
check. Use **Safari** on iOS 16.4 or later, a real device, on `https://chat.phufamily.com`
(or the dev URL). Two accounts help: one phone plus any other client.

Pure rules (detection, dismissal, voice MIME) are unit-tested in `clients/web`; everything below is
what only a device shows.

## 1. Install

- [ ] Open the site in **Safari** (not Chrome, not an in-app browser). A slim banner "Thêm ott chat vào Màn hình chính" shows above the app.
- [ ] Tap **Xem cách**: a sheet with 3 steps, Share icon, Add to Home Screen, Add. Switch language to English: same in English.
- [ ] Tap **Để sau**: banner gone, still gone after reload. Settings (Profile) > Appearance has **Cài đặt trên iPhone**; it opens the same sheet.
- [ ] Follow the steps: Share > Add to Home Screen > Add. The icon is the blue chat bubble, name "ott chat", no black corners.
- [ ] Open from the Home Screen: full screen, no Safari bars, no install banner, no Settings row.
- [ ] Same site in **iPhone Chrome**: no banner. On an Android phone or desktop: no banner.

## 2. Sign in (inside the Home Screen app)

The Home Screen app keeps its own storage: expect to sign in again.

- [ ] Email code: request, code arrives, enter it. The 6-digit field does not zoom the page.
- [ ] Google: the sign-in leaves for Google and **returns into the app**, signed in. If it opens Safari instead and stays there, note it (standalone redirects are the usual iOS trap).
- [ ] Close the app from the app switcher, reopen: still signed in.

## 3. Messages

- [ ] Send a text from the phone; it shows `sending` then `sent`, once.
- [ ] Receive a text from the other client while the app is open: arrives without reload.
- [ ] Tapping a field never zooms the page (composer, search, forms).
- [ ] **Long-press** a message bubble (about half a second): the menu opens (reactions, Reply, Forward, Copy, Pin, ...). No iOS callout or text-selection magnifier on top of it. Reply and Forward work from that menu.
- [ ] Long-press a conversation in the list: its menu opens.

## 4. Voice message

- [ ] Allow the microphone when asked. Hold the mic, speak 3 s, release: the bubble appears and **plays** on the phone and on the other client (iPhone records `audio/mp4`).
- [ ] Deny the microphone: a clear message, no crash.

## 5. Photo upload

- [ ] Attach > photo library: the picker opens, a photo uploads and shows in the thread.
- [ ] Take a photo with the camera: same. A HEIC photo still uploads and displays.

## 6. Call

- [ ] Start a voice call and a video call to the other client; accept on the other side. Audio both ways, video shows.
- [ ] The call controls are clear of the home indicator; the timer is clear of the notch.
- [ ] Lock the phone or switch app during a call: expect audio to stop (iOS web views cannot keep a call alive in the background). Note what happens on return.

## 7. Safe areas, rotation, keyboard

- [ ] Portrait: bottom tab bar and composer sit above the home indicator; the send button is fully tappable.
- [ ] Open the keyboard in a thread: the composer sits directly on the keyboard, with **no extra gap**, and the header stays visible. Dismiss the keyboard: layout returns.
- [ ] Rotate to landscape: nothing under the notch (left/right), list and thread still usable. Rotate back.
- [ ] Scroll a long thread: the page does not rubber-band behind it.
- [ ] Dark mode (Settings > theme, and iOS system dark): status bar text is readable.

## Not covered (comes later)

- Push notifications: **Web Push (D-191), [`web-push.md`](web-push.md)**. From the Home Screen app, Settings → Push notifications gives a notification while the app is closed (iOS 16.4+, permission asked on the tap, never from a Safari tab). Alongside it, D-190 works while the app is running: tab title `(N)`, the Home Screen icon badge, and an opt-in notification from Settings for a live message while the app is in the background.
- Anything while the app is closed: no background delivery on iOS Safari.

## Report

Failures: note iOS version, device, Safari or Home Screen app, and the step number.
