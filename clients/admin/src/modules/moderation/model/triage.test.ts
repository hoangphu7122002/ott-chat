import { describe, expect, it } from 'vitest';
import { en } from '@admin/shared/i18n';
import {
  REJECT_REASONS,
  REJECT_REASON_LABEL_KEYS,
  applyDecision,
  nextPendingId,
  parseReviews,
  reviewState,
  revert,
  stepId,
} from './triage';
import type { Review, ReviewMap } from './triage';

const approved = (at = '2026-11-18T00:00:00.000Z'): Review => ({ decision: 'approved', at });
const rejected = (reason: Review['reason'] = 'needsReview'): Review => ({
  decision: 'rejected',
  reason: reason ?? 'other',
  at: '2026-11-18T00:00:00.000Z',
});

describe('applyDecision / revert', () => {
  it('records the decision and remembers what it replaced', () => {
    const before: ReviewMap = { b: rejected() };
    const { next, undo } = applyDecision(before, ['a', 'b'], approved());
    expect(next.a?.decision).toBe('approved');
    expect(next.b?.decision).toBe('approved');
    expect(undo).toEqual({ a: null, b: rejected() });
    expect(before.b?.decision).toBe('rejected');
  });

  it('undo restores the earlier reviews exactly, and un-reviews what had none', () => {
    const before: ReviewMap = { b: rejected('wrongReason') };
    const { next, undo } = applyDecision(before, ['a', 'b'], approved());
    expect(revert(next, undo)).toEqual(before);
  });

  it('skips an entry already decided the same way, so undo does not claim it', () => {
    const before: ReviewMap = { a: approved() };
    const { undo } = applyDecision(before, ['a', 'b'], approved());
    expect(Object.keys(undo)).toEqual(['b']);
  });

  it('a rejection with a different reason is a change', () => {
    const before: ReviewMap = { a: rejected('needsReview') };
    expect(Object.keys(applyDecision(before, ['a'], rejected('other')).undo)).toEqual(['a']);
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

describe('parseReviews', () => {
  it('reads what was stored', () => {
    const stored = JSON.stringify({ a: approved(), b: rejected('wrongReason') });
    expect(parseReviews(stored)).toEqual({ a: approved(), b: rejected('wrongReason') });
  });

  it('survives garbage: bad JSON, wrong shapes, unknown decisions and reasons', () => {
    expect(parseReviews(null)).toEqual({});
    expect(parseReviews('{not json')).toEqual({});
    expect(parseReviews('[1,2]')).toEqual({});
    expect(
      parseReviews(
        JSON.stringify({
          ok: { decision: 'approved', at: 't' },
          badDecision: { decision: 'maybe', at: 't' },
          noTime: { decision: 'approved' },
          oddReason: { decision: 'rejected', reason: 'because', at: 't' },
        }),
      ),
    ).toEqual({ ok: { decision: 'approved', at: 't' }, oddReason: { decision: 'rejected', at: 't' } });
  });
});

describe('reject reasons', () => {
  it('every reason has a label that exists in the catalogue', () => {
    for (const reason of REJECT_REASONS) expect(REJECT_REASON_LABEL_KEYS[reason] in en).toBe(true);
  });
});
