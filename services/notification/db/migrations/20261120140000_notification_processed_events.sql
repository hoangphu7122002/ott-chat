-- notification's own database (D-184): `public.processed_events`, the consumer's
-- idempotency table (D-56, AGENTS rule 9), created here as well.
--
-- Until D-184 it came from platform's baseline in the shared Supabase database.
-- On Neon there is no platform owner, so the service that uses it carries the
-- definition, exactly as analytics' baseline does. Identical to platform's, so a
-- Supabase database that already has it is untouched (`if not exists`).
CREATE TABLE IF NOT EXISTS public.processed_events (
    event_id uuid NOT NULL,
    handler text NOT NULL,
    processed_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT processed_events_pkey PRIMARY KEY (event_id, handler)
);

COMMENT ON TABLE public.processed_events IS 'Consumer de-duplication. A handler inserts before acting; ON CONFLICT DO NOTHING means it has already run.';

ALTER TABLE public.processed_events ENABLE ROW LEVEL SECURITY;
