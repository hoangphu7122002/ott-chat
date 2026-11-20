import { describe, expect, it } from 'vitest';
import {
  createInviteTerms,
  DEFAULT_INVITE_DAYS,
  inviteState,
  MAX_INVITE_DAYS,
  MAX_INVITE_USES,
  type GroupInvite,
} from '@chat/domain/group-invite.js';

const NOW = new Date('2026-01-01T00:00:00Z');
const DAY = 24 * 60 * 60 * 1000;

describe('createInviteTerms (FR-2.12, D-176)', () => {
  it('defaults to seven days and unlimited uses', () => {
    const terms = createInviteTerms({}, NOW);
    expect(terms).toEqual({
      ok: true,
      value: { expiresAt: new Date(NOW.getTime() + DEFAULT_INVITE_DAYS * DAY), maxUses: null },
    });
    expect(DEFAULT_INVITE_DAYS).toBe(7);
  });

  it('takes an explicit number of days and uses', () => {
    const terms = createInviteTerms({ expiresInDays: 30, maxUses: 5 }, NOW);
    expect(terms).toEqual({ ok: true, value: { expiresAt: new Date(NOW.getTime() + 30 * DAY), maxUses: 5 } });
  });

  it('null days means never expires; null uses means unlimited', () => {
    expect(createInviteTerms({ expiresInDays: null, maxUses: null }, NOW)).toEqual({
      ok: true,
      value: { expiresAt: null, maxUses: null },
    });
  });

  it.each([0, -1, 1.5, MAX_INVITE_DAYS + 1, Number.NaN])('refuses %s days', (days) => {
    const terms = createInviteTerms({ expiresInDays: days }, NOW);
    expect(terms.ok).toBe(false);
  });

  it.each([0, -3, 2.5, MAX_INVITE_USES + 1])('refuses %s uses', (uses) => {
    expect(createInviteTerms({ maxUses: uses }, NOW).ok).toBe(false);
  });
});

describe('inviteState', () => {
  const base: GroupInvite = {
    id: 'i',
    conversationId: 'c',
    createdBy: 'o',
    createdAt: NOW,
    expiresAt: new Date(NOW.getTime() + DAY),
    maxUses: 2,
    useCount: 0,
    revokedAt: null,
  };

  it('is active inside its window and under its limit', () => {
    expect(inviteState(base, NOW)).toBe('active');
  });

  it('expires exactly at expiresAt (the instant itself is already expired)', () => {
    expect(inviteState(base, new Date(base.expiresAt!.getTime() - 1))).toBe('active');
    expect(inviteState(base, base.expiresAt!)).toBe('expired');
  });

  it('is exhausted at maxUses', () => {
    expect(inviteState({ ...base, useCount: 1 }, NOW)).toBe('active');
    expect(inviteState({ ...base, useCount: 2 }, NOW)).toBe('exhausted');
  });

  it('never expires with a null expiry, and is unlimited with a null max', () => {
    expect(
      inviteState({ ...base, expiresAt: null, maxUses: null, useCount: 1e6 }, new Date('2099-01-01')),
    ).toBe('active');
  });

  it('revoked wins over every other state', () => {
    expect(inviteState({ ...base, revokedAt: NOW, useCount: 2 }, new Date('2099-01-01'))).toBe('revoked');
  });
});
