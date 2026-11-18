import { describe, expect, it } from 'vitest';
import { ErrorCode } from '@ott/kernel';
import {
  isModerationRetraction,
  parseReviewVerdict,
  REJECT_REASONS,
  restoresMessage,
  sameVerdict,
} from '@chat/domain/moderation-review.js';

const verdict = (decision: string, reason?: string) => {
  const parsed = parseReviewVerdict(decision, reason);
  if (!parsed.ok) throw new Error(parsed.error.message);
  return parsed.value;
};

describe('parseReviewVerdict (FR-7.3, D-152)', () => {
  it('accepts approved and pending without a reason', () => {
    expect(parseReviewVerdict('approved')).toEqual({ ok: true, value: { decision: 'approved' } });
    expect(parseReviewVerdict('pending')).toEqual({ ok: true, value: { decision: 'pending' } });
  });

  it.each(REJECT_REASONS)('accepts a rejection with the reason %s', (reason) => {
    expect(parseReviewVerdict('rejected', reason)).toEqual({
      ok: true,
      value: { decision: 'rejected', reason },
    });
  });

  it.each([
    ['an unknown decision', 'maybe', undefined],
    ['a rejection without a reason', 'rejected', undefined],
    ['a rejection with an unknown reason', 'rejected', 'because'],
    ['an approval with a reason', 'approved', 'other'],
    ['a withdrawal with a reason', 'pending', 'other'],
  ])('refuses %s as INVALID', (_name, decision, reason) => {
    const result = parseReviewVerdict(decision, reason);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe(ErrorCode.Invalid);
  });
});

describe('restoresMessage', () => {
  it('is true only for "the message was fine"', () => {
    expect(restoresMessage(verdict('rejected', 'wrongRetraction'))).toBe(true);
    expect(restoresMessage(verdict('rejected', 'needsReview'))).toBe(false);
    expect(restoresMessage(verdict('rejected', 'wrongReason'))).toBe(false);
    expect(restoresMessage(verdict('rejected', 'other'))).toBe(false);
    expect(restoresMessage(verdict('approved'))).toBe(false);
    expect(restoresMessage(verdict('pending'))).toBe(false);
  });
});

describe('sameVerdict', () => {
  it('compares the decision, and the reason of a rejection', () => {
    expect(sameVerdict(verdict('approved'), verdict('approved'))).toBe(true);
    expect(sameVerdict(verdict('rejected', 'other'), verdict('rejected', 'other'))).toBe(true);
    expect(sameVerdict(verdict('rejected', 'other'), verdict('rejected', 'needsReview'))).toBe(false);
    expect(sameVerdict(verdict('approved'), verdict('pending'))).toBe(false);
  });
});

describe('isModerationRetraction', () => {
  const at = new Date('2026-01-01T00:00:00Z');
  it('needs a retraction with no retractor and a reason', () => {
    expect(isModerationRetraction({ retractedAt: at, retractedBy: null, retractedReason: 'tier2' })).toBe(
      true,
    );
    expect(isModerationRetraction({ retractedAt: at, retractedBy: 'u1', retractedReason: null })).toBe(false);
    expect(isModerationRetraction({ retractedAt: at, retractedBy: null, retractedReason: null })).toBe(false);
    expect(isModerationRetraction({ retractedAt: null, retractedBy: null, retractedReason: null })).toBe(
      false,
    );
  });
});
