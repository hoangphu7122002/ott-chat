import type { HttpResponse } from '@ott/platform/http';
import { notImplemented } from './not-implemented.js';

/**
 * New registrations per day (FR-6.6) — **ticket #60 owns this file**.
 *
 * Reads `identity.profiles.created_at` — a cross-schema read (D-06), the same
 * pattern `notification`'s `external-tables.ts` already uses for
 * `public.processed_events`: only the columns this query touches are
 * declared, and a test checks they still exist. No event, no new publisher
 * (`docs/plan/release-8-statistics.md` T3).
 */
export async function getRegistrationsPerDay(): Promise<HttpResponse> {
  return notImplemented('release #8', 'ticket #60 — new registrations per day');
}
