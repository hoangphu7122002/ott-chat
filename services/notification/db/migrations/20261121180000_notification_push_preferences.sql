-- D-193, FR-8.7 — what a person wants a phone notification for: one row per user, read by the push
-- channel (FCM and Web Push alike) before it sends, and changed from Settings through
-- GET/PUT /api/v1/notification-preferences. Server-side, so the choice holds for every device the
-- person has, and for a push sent while no app is running.
--
-- No row means the defaults, which live in domain/push-preferences.ts (message, mention and social on,
-- reaction off, hide-content off): a person who never opens Settings costs no row, and changing a
-- default later is a code change that reaches everyone who has not chosen. The columns therefore have
-- no SQL DEFAULT — the code that writes the row supplies every value, so the default is stated once.
--
-- No foreign keys and no CHECK constraints (D-104, D-105): `user_id` names identity.profiles.id, and
-- the five booleans are the vocabulary parsed in domain/push-preferences.ts. Soft delete only
-- (NFR-10): an account erasure (D-147) retires the row; saving again revives it.

CREATE TABLE notification.push_preferences (
    user_id uuid NOT NULL,              -- identity.profiles.id; no FK (D-104)
    message_enabled boolean NOT NULL,   -- a new message in a conversation that is not muted
    mention_enabled boolean NOT NULL,   -- someone @mentions me (overrides a GROUP mute, never a 1:1 mute)
    social_enabled boolean NOT NULL,    -- a friend request received; I was added to a group
    reaction_enabled boolean NOT NULL,  -- someone reacted to my message
    hide_content boolean NOT NULL,      -- show "New message" instead of the message text
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    deleted_at timestamp with time zone,
    CONSTRAINT push_preferences_pkey PRIMARY KEY (user_id)
);

COMMENT ON TABLE notification.push_preferences IS 'One row per person who changed a phone-notification setting (D-193). No row = the defaults in domain/push-preferences.ts. Read by the push channel for every recipient before it sends.';

-- Row level security, as on every table in this service's schema (20261120140100).
ALTER TABLE notification.push_preferences ENABLE ROW LEVEL SECURITY;
