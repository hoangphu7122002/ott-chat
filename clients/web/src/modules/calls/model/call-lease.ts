/**
 * "Is another tab of this browser already in a call?" (FR-14, D-153) — the pure
 * half. A tab in a call writes a lease to `localStorage` and renews it every
 * couple of seconds; any other tab reads it before it rings or dials. A lease
 * nobody renewed (the tab crashed, the laptop slept) goes stale on its own, so
 * a dead tab cannot lock the account out of calling.
 *
 * Not a lock — two tabs can still race to start within the same millisecond,
 * and then the server's `busy` and the machine's own glare rule settle it. The
 * lease only has to be right for the human-speed case: a person with two tabs
 * open, one of them already talking.
 */

export interface CallLease {
  readonly tabId: string;
  readonly callId: string | null;
  readonly renewedAtMs: number;
}

/** A lease renewed this recently is alive. Renewal is every `LEASE_RENEW_MS`, so a missed beat or two is tolerated. */
export const LEASE_TTL_MS = 6_000;
export const LEASE_RENEW_MS = 2_000;

/** Parses what `localStorage` held, or `null` for anything that is not a lease — never throws. */
export function parseLease(raw: string | null): CallLease | null {
  if (raw === null) return null;
  try {
    const value: unknown = JSON.parse(raw);
    if (typeof value !== 'object' || value === null) return null;
    const { tabId, callId, renewedAtMs } = value as Record<string, unknown>;
    if (typeof tabId !== 'string' || typeof renewedAtMs !== 'number') return null;
    return { tabId, callId: typeof callId === 'string' ? callId : null, renewedAtMs };
  } catch {
    return null;
  }
}

/** Another tab holds a live lease. A tab's own lease never counts against it. */
export function isHeldByOtherTab(lease: CallLease | null, myTabId: string, nowMs: number): boolean {
  if (lease === null || lease.tabId === myTabId) return false;
  return nowMs - lease.renewedAtMs < LEASE_TTL_MS;
}
