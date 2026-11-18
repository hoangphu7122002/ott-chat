import type { CallsStatusDto } from '@chat/contract/api/call';
import type { ApiResult } from '@web/api';

/**
 * Are calls on? — decided from the answer to `GET /calls/status` (D-153, the kill switch). Pure, so the
 * rule is one test and not a manual check against a switched-off stack.
 *
 * - `{ enabled: true }` → **on**.
 * - `{ enabled: false }` → **off** (a server that says so in words).
 * - **404 → off.** That is how a switched-off server answers every `/calls/*` route, and how a server
 *   from before calls existed answers: in both there is nothing to call with, so no button is drawn.
 * - Anything else (a network failure, a 5xx, a 401 mid-refresh) → **unknown**: the buttons stay hidden
 *   for now, and the query is allowed to try again, rather than caching "off" for a blip.
 */
export type CallsAvailability = 'on' | 'off' | 'unknown';

export function callsAvailability(result: ApiResult<CallsStatusDto>): CallsAvailability {
  if (result.ok) return result.value.enabled ? 'on' : 'off';
  return result.error.status === 404 ? 'off' : 'unknown';
}
