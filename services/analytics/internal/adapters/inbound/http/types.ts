import type { Clock } from '@ott/kernel';
import type { HttpHandler, IsAdmin, VerifyAccessToken } from '@ott/platform/http';
import type { StatisticsReader } from '@analytics/application/ports.js';

/**
 * What every analytics HTTP handler needs. Same shape as chat's `ChatDeps`
 * (`services/chat/internal/adapters/inbound/http/types.ts`) — the request,
 * response, caller, responder and router all come from `@ott/platform/http`,
 * identical in every service; this is the one part that is analytics's own.
 *
 * `statistics` is optional the same way `ChatDeps.media` was through release
 * #6: absent everywhere until T1/T2/T3 wire a real adapter, so an environment
 * without one configured answers 501 rather than failing at module load. The
 * six handlers this ticket (T0) adds never read it — each is an unconditional
 * `notImplemented` — but the field is declared now so T1–T3 do not also have
 * to touch this file (`handlers/README.md`'s reasoning, repeated here).
 */
export interface AnalyticsDeps {
  readonly statistics?: StatisticsReader;
  readonly clock: Clock;
  readonly verifyAccessToken: VerifyAccessToken;
  /** D-125: answers from `identity.admins`; gates the six system routes and `/admin/*`. */
  readonly isAdmin: IsAdmin;
}

export type AnalyticsHandler = HttpHandler<AnalyticsDeps>;
