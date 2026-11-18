import { getDau, getByKind, getMessagesPerDay, getReactions } from './handlers/reads.js';
import { getRegistrationsPerDay } from './handlers/registrations.js';
import { getTopGroups } from './handlers/top-groups.js';
import { getMyActivity } from './handlers/me.js';
import { getAdminByUser, getMembershipChurn } from './handlers/admin.js';
import { assertRoutesAreUnambiguous, type HttpApp, type Route } from '@ott/platform/http';
import type { AnalyticsDeps } from './types.js';

/**
 * All six `/analytics/*` routes, declared once by this seam ticket (#57) so
 * that #58, #59 and #60 never have to edit this file — the release #6/#7
 * collision this repository already paid for once
 * (`services/chat/internal/adapters/inbound/http/routes.ts`). Each answers
 * 501 today, naming the ticket that implements it.
 */
const routes: readonly Route<AnalyticsDeps>[] = [
  // ticket #58 — FR-6.1, 6.2, 6.3, 6.5: the four figures that need no new data.
  { method: 'get', path: '/messages-per-day', handler: getMessagesPerDay },
  { method: 'get', path: '/dau', handler: getDau },
  { method: 'get', path: '/by-kind', handler: getByKind },
  { method: 'get', path: '/reactions', handler: getReactions },

  // ticket #59 — FR-6.4: the conversation dimension.
  { method: 'get', path: '/top-groups', handler: getTopGroups },

  // ticket #60 — FR-6.6: new registrations per day, read from identity's schema.
  { method: 'get', path: '/registrations-per-day', handler: getRegistrationsPerDay },

  // release #12 ticket S1 — the caller's own activity (D-124).
  { method: 'get', path: '/me', handler: getMyActivity },

  // release #13 ticket S2 — admin only (D-125): each user's activity.
  { method: 'get', path: '/admin/by-user', handler: getAdminByUser },

  // D-150 — admin only: group members joined / left per day.
  { method: 'get', path: '/membership-churn', handler: getMembershipChurn },
];

// Checked once, at load — proves the table stays unambiguous as tickets fill it in.
assertRoutesAreUnambiguous(routes);

/**
 * Analytics's HTTP surface. `basePath` matches every other service's
 * (`chat`'s is `/api/v1`) — the leading `/analytics` API Gateway route key
 * lives in Terraform (T5, plan only), not here.
 */
export const analyticsApp: HttpApp<AnalyticsDeps> = {
  basePath: '/api/v1/analytics',
  routes,
};
