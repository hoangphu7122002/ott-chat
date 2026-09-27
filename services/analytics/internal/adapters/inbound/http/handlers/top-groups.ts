import type { HttpResponse } from '@ott/platform/http';
import { notImplemented } from './not-implemented.js';

/**
 * The conversation dimension (FR-6.4) — **ticket #59 owns this file**.
 *
 * `MessageSentEvent` already carries `conversationId`; what is missing is a
 * place to put it. Ticket #59 adds `analytics.daily_conversation_activity`
 * (migration + Drizzle table + the writer's `INSERT … ON CONFLICT`, all in
 * the same claim-and-increment as the existing tables so FR-6.7 still holds
 * for this one too), then this route
 * (`docs/plan/release-8-statistics.md` T2). It cannot be backfilled: events
 * already consumed are gone from the queue, so the chart starts at deploy
 * time.
 */
export async function getTopGroups(): Promise<HttpResponse> {
  return notImplemented('release #8', 'ticket #59 — most active groups');
}
