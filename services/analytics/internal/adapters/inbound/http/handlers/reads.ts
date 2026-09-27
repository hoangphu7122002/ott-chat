import type { HttpResponse } from '@ott/platform/http';
import { notImplemented } from './not-implemented.js';

/**
 * The four figures that need no new data (FR-6.1, 6.2, 6.3, 6.5) —
 * **ticket #58 owns this file**.
 *
 * `daily_user_activity` and `daily_reactions` (release #5 T3) already carry
 * everything these four routes answer from; ticket #58 is a date range, a
 * `StatisticsReader` implementation, and the DTOs `contract/api/statistics.ts`
 * already declared. Nothing here writes — if a use case in that ticket needs
 * a write, the ticket is wrong (`docs/plan/release-8-statistics.md` T1).
 */
export async function getMessagesPerDay(): Promise<HttpResponse> {
  return notImplemented('release #8', 'ticket #58 — messages per day');
}

export async function getDau(): Promise<HttpResponse> {
  return notImplemented('release #8', 'ticket #58 — daily active users');
}

export async function getByKind(): Promise<HttpResponse> {
  return notImplemented('release #8', 'ticket #58 — distribution by content type');
}

export async function getReactions(): Promise<HttpResponse> {
  return notImplemented('release #8', 'ticket #58 — reaction counts by type');
}
