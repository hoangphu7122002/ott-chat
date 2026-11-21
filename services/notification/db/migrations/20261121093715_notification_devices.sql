-- D-189, FR-8.5 — the devices that may be sent a phone notification (the sideloaded Android app,
-- through Firebase Cloud Messaging). Owned by notification, in notification's own database.
--
-- One row per installed copy of the app, keyed by its FCM registration token. No foreign keys and
-- no CHECK constraints (D-104, D-105): `user_id` names identity.profiles.id, `platform` is a
-- vocabulary parsed in domain/device.ts, and the per-user cap is a business rule there too.
-- Soft delete only (NFR-10): a retired token (sign-out, FCM said UNREGISTERED, evicted past the
-- cap) keeps its row, and a later registration of the same token revives it.

CREATE TABLE notification.devices (
    id uuid NOT NULL,
    user_id uuid NOT NULL,            -- identity.profiles.id; no FK (D-104)
    token text NOT NULL,              -- the FCM registration token
    platform text NOT NULL,           -- 'android' — parsed in domain/device.ts
    app_version text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    last_seen_at timestamp with time zone DEFAULT now() NOT NULL,
    deleted_at timestamp with time zone,
    CONSTRAINT devices_pkey PRIMARY KEY (id)
);

COMMENT ON TABLE notification.devices IS 'One row per installed app that can be sent a phone notification, by FCM registration token (D-189). A token is a physical install: registering it again moves it to the caller, revives it and bumps last_seen_at.';

-- A mechanism the upsert depends on (D-105): `register` is INSERT ... ON CONFLICT (token). Not
-- partial: a soft-deleted token must conflict too, so it is revived rather than duplicated.
CREATE UNIQUE INDEX devices_token_unique ON notification.devices USING btree (token);

-- "A user's live devices": the push fan-out reads these, and the per-user cap orders them by
-- last_seen_at.
CREATE INDEX devices_user_idx ON notification.devices USING btree (user_id, last_seen_at DESC) WHERE (deleted_at IS NULL);

-- Row level security, as on every table in this service's schema (20261120140100).
ALTER TABLE notification.devices ENABLE ROW LEVEL SECURITY;
