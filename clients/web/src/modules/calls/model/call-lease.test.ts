import { describe, expect, it } from 'vitest';
import { LEASE_TTL_MS, isHeldByOtherTab, parseLease } from './call-lease';

const lease = (tabId: string, renewedAtMs: number) => ({ tabId, callId: 'c', renewedAtMs });

describe('isHeldByOtherTab', () => {
  it('is true for another tab that renewed recently', () => {
    expect(isHeldByOtherTab(lease('other', 1000), 'me', 1000 + LEASE_TTL_MS - 1)).toBe(true);
  });

  it('is false once the other tab stopped renewing — a crashed tab cannot lock calling out', () => {
    expect(isHeldByOtherTab(lease('other', 1000), 'me', 1000 + LEASE_TTL_MS)).toBe(false);
  });

  it("never counts the tab's own lease against it", () => {
    expect(isHeldByOtherTab(lease('me', 1000), 'me', 1001)).toBe(false);
  });

  it('is false when there is no lease', () => {
    expect(isHeldByOtherTab(null, 'me', 1)).toBe(false);
  });
});

describe('parseLease', () => {
  it('reads what was written', () => {
    expect(parseLease(JSON.stringify(lease('t', 5)))).toEqual(lease('t', 5));
  });

  it('is null for anything else, and never throws', () => {
    expect(parseLease(null)).toBeNull();
    expect(parseLease('{ not json')).toBeNull();
    expect(parseLease('[]')).toBeNull();
    expect(parseLease(JSON.stringify({ tabId: 1, renewedAtMs: 'x' }))).toBeNull();
  });
});
