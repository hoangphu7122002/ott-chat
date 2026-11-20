-- FR-5.17, D-179: polls are counted as their own content kind (FR-6.3), exactly as voice
-- messages are (20261120090000_analytics_audio_count.sql). Additive: existing rows read 0, and an
-- older Lambda that does not know the column keeps working (its upserts never name it).
ALTER TABLE analytics.daily_user_activity
    ADD COLUMN IF NOT EXISTS poll_count bigint DEFAULT 0 NOT NULL;
