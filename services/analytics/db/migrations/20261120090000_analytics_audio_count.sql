-- FR-5.14, D-168: voice messages are counted as their own content kind.
-- Additive and nullable-safe: existing rows read 0, an older Lambda that does not
-- know the column keeps working (its upserts never name it).
ALTER TABLE analytics.daily_user_activity
    ADD COLUMN IF NOT EXISTS audio_count bigint DEFAULT 0 NOT NULL;
