-- Migration for AI service guardrails: usage ledger, daily aggregates, consent, result cache.
-- Conforms to AGENTS.md Hard Rules 6 (no foreign keys), 7 (TEXT only, deleted_at, no CHECK constraints),
-- 15 (forward-only, owner schema 'ai').

CREATE SCHEMA IF NOT EXISTS ai;
COMMENT ON SCHEMA ai IS 'Owned by the AI gateway service: usage ledger, daily rollups, user consent, cached results.';

-- 1. Usage ledger: atomic reservation, settlement, and expiration
CREATE TABLE ai.usage_ledger (
  id TEXT PRIMARY KEY,
  caller_service TEXT NOT NULL,
  caller_user_id TEXT NOT NULL,
  feature TEXT NOT NULL,
  provider TEXT NOT NULL,
  model TEXT NOT NULL,
  status TEXT NOT NULL,
  reserved_cost_micro_usd BIGINT NOT NULL,
  settled_cost_micro_usd BIGINT NOT NULL DEFAULT 0,
  input_tokens INTEGER,
  output_tokens INTEGER,
  latency_ms INTEGER,
  idempotency_key TEXT NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  deleted_at TIMESTAMPTZ
);

COMMENT ON COLUMN ai.usage_ledger.id IS 'uuidv7 transaction identifier';
COMMENT ON COLUMN ai.usage_ledger.caller_user_id IS 'References identity.profiles.id (soft reference, no foreign key)';
COMMENT ON COLUMN ai.usage_ledger.expires_at IS 'TTL timestamp for reaper if caller crashes before settling';

CREATE UNIQUE INDEX usage_ledger_caller_idempotency_idx
  ON ai.usage_ledger (caller_service, idempotency_key)
  WHERE deleted_at IS NULL;

CREATE INDEX usage_ledger_status_expires_idx
  ON ai.usage_ledger (status, expires_at)
  WHERE deleted_at IS NULL;

CREATE INDEX usage_ledger_user_created_idx
  ON ai.usage_ledger (caller_user_id, created_at)
  WHERE deleted_at IS NULL;

-- 2. Daily rollups for fast cap checks
CREATE TABLE ai.usage_daily (
  scope TEXT NOT NULL,
  day DATE NOT NULL,
  total_cost_micro_usd BIGINT NOT NULL DEFAULT 0,
  total_requests INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  deleted_at TIMESTAMPTZ,
  PRIMARY KEY (scope, day)
);

COMMENT ON TABLE ai.usage_daily IS 'Daily rollup aggregated by scope (user:<uuid>, global, global_month)';

-- 3. User consent per feature and provider
CREATE TABLE ai.consent (
  user_id TEXT NOT NULL,
  feature TEXT NOT NULL,
  provider TEXT NOT NULL,
  notice_version TEXT NOT NULL,
  consented_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  revoked_at TIMESTAMPTZ,
  deleted_at TIMESTAMPTZ,
  PRIMARY KEY (user_id, feature, provider)
);

COMMENT ON COLUMN ai.consent.user_id IS 'References identity.profiles.id (soft reference, no foreign key)';

-- 4. Result cache with SHA-256 keys (NO raw prompt/text stored)
CREATE TABLE ai.result_cache (
  cache_key TEXT PRIMARY KEY,
  feature TEXT NOT NULL,
  provider TEXT NOT NULL,
  model TEXT NOT NULL,
  result_json TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at TIMESTAMPTZ NOT NULL,
  deleted_at TIMESTAMPTZ
);

COMMENT ON TABLE ai.result_cache IS 'Deterministic result cache keyed by sha256; never stores raw prompt content';
CREATE INDEX result_cache_expires_idx ON ai.result_cache (expires_at) WHERE deleted_at IS NULL;
