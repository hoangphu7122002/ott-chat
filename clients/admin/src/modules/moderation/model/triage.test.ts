import { describe, expect, it } from 'vitest';
import { en } from '@admin/shared/i18n';
import {
  REJECT_REASONS,
  REJECT_REASON_LABEL_KEYS,
  nextPendingId,
  planDecision,
  restoresMessage,
  reviewState,
  stepId,
} from './triage';
import type { Review, ReviewMap } from './triage';

const approved = (at = '2026-11-18T00:00:00.000Z'): Review => ({ decision: 'approved', at, restored: false });
const rejected = (reason: Review['reason'] = 'needsReview'): Review => ({
  decision: 'rejected',
  reason: reason ?? 'other',
  at: '2026-11-18T00:00:00.000Z',
  restored: reason === 'wrongRetraction',
});

describe('planDecision', () => {
  it('lists the entries that change and what each had, so the action can be taken back', () => {
    const before: ReviewMap = { b: rejected() };
    const { changed, undo } = planDecision(before, ['a', 'b'], approved());
    expect(changed).toEqual(['a', 'b']);
    expect(undo).toEqual({ a: null, b: rejected() });
  });

  it('skips an entry already decided the same way, so undo does not claim it', () => {
    const before: ReviewMap = { a: approved() };
    const { changed, undo } = planDecision(before, ['a', 'b'], approved());
    expect(changed).toEqual(['b']);
    expect(Object.keys(undo)).toEqual(['b']);
  });

  it('a rejection with a different reason is a change', () => {
    const before: ReviewMap = { a: rejected('needsReview') };
    expect(planDecision(before, ['a'], rejected('other')).changed).toEqual(['a']);
  });
});

describe('restoresMessage', () => {
  it('is only the reason that says the message was fine', () => {
    expect(restoresMessage({ decision: 'rejected', reason: 'wrongRetraction' })).toBe(true);
    expect(restoresMessage({ decision: 'rejected', reason: 'needsReview' })).toBe(false);
    expect(restoresMessage({ decision: 'approved' })).toBe(false);
  });
});

describe('reviewState', () => {
  it('is pending for an entry with no review', () => {
    expect(reviewState({}, 'x')).toBe('pending');
    expect(reviewState({ x: approved() }, 'x')).toBe('approved');
  });
});

describe('nextPendingId (auto-advance)', () => {
  const ids = ['a', 'b', 'c', 'd'];

  it('goes to the next entry that still needs a decision', () => {
    expect(nextPendingId(ids, { b: approved() }, 'a', new Set(['a']))).toBe('c');
  });

  it('skips the entries being decided right now (a batch)', () => {
    expect(nextPendingId(ids, {}, 'a', new Set(['a', 'b', 'c']))).toBe('d');
  });

  it('falls back to the nearest earlier pending entry at the end of the list', () => {
    expect(nextPendingId(ids, { a: approved() }, 'd', new Set(['d']))).toBe('c');
  });

  it('is null when nothing is left, and starts from the top with no current entry', () => {
    expect(
      nextPendingId(ids, { a: approved(), b: approved(), c: approved() }, 'd', new Set(['d'])),
    ).toBeNull();
    expect(nextPendingId(ids, {}, null, new Set())).toBe('a');
  });
});

describe('stepId (J / K)', () => {
  const ids = ['a', 'b', 'c'];

  it('moves one step and stops at the ends', () => {
    expect(stepId(ids, 'a', 1)).toBe('b');
    expect(stepId(ids, 'c', 1)).toBe('c');
    expect(stepId(ids, 'a', -1)).toBe('a');
  });

  it('starts at the first (next) or last (previous) entry when none is current', () => {
    expect(stepId(ids, null, 1)).toBe('a');
    expect(stepId(ids, null, -1)).toBe('c');
    expect(stepId([], null, 1)).toBeNull();
  });
});

describe('reject reasons', () => {
  it('every reason has a label that exists in the catalogue', () => {
    for (const reason of REJECT_REASONS) expect(REJECT_REASON_LABEL_KEYS[reason] in en).toBe(true);
  });
});
