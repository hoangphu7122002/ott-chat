-- D-191, FR-8.6 — a second provider for phone notifications: Web Push (VAPID, RFC 8292/8030/8291) to
-- the iPhone PWA and to desktop/Android browsers, beside FCM (D-189). Same table, same owner, same
-- soft-delete and per-user cap; a row is now an FCM install OR a browser push subscription.
--
-- No foreign keys and no CHECK constraints (D-104, D-105): `provider` is a vocabulary parsed in
-- domain/device.ts, and "a webpush row has its endpoint and keys" is the same parser's rule.
--
-- `token` stays the one handle (NOT NULL, unique, what `DELETE /devices/:token` names): for FCM it is
-- the registration token, for Web Push it is the lowercase hex SHA-256 of the endpoint (64 chars),
-- which the browser can compute on its own and which keeps a long push URL out of a request path.

ALTER TABLE notification.devices ADD COLUMN provider text DEFAULT 'fcm' NOT NULL;  -- 'fcm' | 'webpush'
ALTER TABLE notification.devices ADD COLUMN endpoint text;                         -- webpush: the push service URL (https, allow-listed host)
ALTER TABLE notification.devices ADD COLUMN p256dh text;                           -- webpush: the browser's ECDH public key, base64url
ALTER TABLE notification.devices ADD COLUMN auth text;                             -- webpush: the browser's auth secret, base64url
ALTER TABLE notification.devices ADD COLUMN user_agent text;                       -- webpush: for telling devices apart, optional

COMMENT ON COLUMN notification.devices.provider IS 'fcm (token = FCM registration token) or webpush (token = sha256 hex of endpoint). Existing rows are fcm.';
COMMENT ON COLUMN notification.devices.endpoint IS 'Web Push only. The push service URL the sender POSTs to; validated against an allow-list of push hosts (SSRF) before it is stored.';

-- A mechanism (D-105): one subscription is one row. NULLs (every FCM row) never conflict. Not
-- partial: a soft-deleted endpoint must conflict too, so subscribing again revives it.
CREATE UNIQUE INDEX devices_endpoint_unique ON notification.devices USING btree (endpoint);
