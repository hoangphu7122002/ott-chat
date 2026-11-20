import { describe, expect, it } from 'vitest';
import { ErrorCode } from '@ott/kernel';
import { POLL_LIMITS } from '@chat/contract/api/poll.js';
import {
  POLL_MAX_OPEN_MS,
  POLL_MAX_OPTION_CHARS,
  POLL_MAX_OPTIONS,
  POLL_MAX_QUESTION_CHARS,
  POLL_MIN_OPTIONS,
  createPoll,
  isPollClosed,
  validateQuestion,
  voteForOptions,
  type Poll,
} from '@chat/domain/poll.js';

const NOW = new Date('2026-06-01T10:00:00Z');

const poll = (over: Partial<Poll> = {}): Poll => ({
  options: [
    { id: 'o1', text: 'Pho' },
    { id: 'o2', text: 'Bun cha' },
    { id: 'o3', text: 'Com tam' },
  ],
  multiple: false,
  anonymous: false,
  closesAt: null,
  closedAt: null,
  ...over,
});

describe('limits are the contract limits (the domain may not import contract/, so they are pinned here)', () => {
  it('match POLL_LIMITS', () => {
    expect(POLL_MIN_OPTIONS).toBe(POLL_LIMITS.minOptions);
    expect(POLL_MAX_OPTIONS).toBe(POLL_LIMITS.maxOptions);
    expect(POLL_MAX_QUESTION_CHARS).toBe(POLL_LIMITS.maxQuestionChars);
    expect(POLL_MAX_OPTION_CHARS).toBe(POLL_LIMITS.maxOptionChars);
    expect(POLL_MAX_OPEN_MS).toBe(POLL_LIMITS.maxOpenMs);
  });
});

describe('validateQuestion', () => {
  it('trims and accepts', () => {
    expect(validateQuestion('  Lunch?  ')).toEqual({ ok: true, value: 'Lunch?' });
  });
  it('refuses an empty one and one over the limit, counting characters not UTF-16 units', () => {
    expect(validateQuestion('   ').ok).toBe(false);
    expect(validateQuestion('x'.repeat(POLL_MAX_QUESTION_CHARS)).ok).toBe(true);
    expect(validateQuestion('x'.repeat(POLL_MAX_QUESTION_CHARS + 1)).ok).toBe(false);
    expect(validateQuestion('😀'.repeat(POLL_MAX_QUESTION_CHARS)).ok).toBe(true);
  });
});

describe('createPoll (FR-5.17)', () => {
  it('numbers options o1.. in order and defaults to single choice, not anonymous, no close time', () => {
    const result = createPoll({ options: ['A', 'B'] }, NOW);
    expect(result).toEqual({
      ok: true,
      value: {
        options: [
          { id: 'o1', text: 'A' },
          { id: 'o2', text: 'B' },
        ],
        multiple: false,
        anonymous: false,
        closesAt: null,
        closedAt: null,
      },
    });
  });

  it('trims options and keeps the flags', () => {
    const result = createPoll({ options: [' A ', 'B'], multiple: true, anonymous: true }, NOW);
    expect(result.ok && result.value).toMatchObject({ multiple: true, anonymous: true });
    expect(result.ok && result.value.options[0]?.text).toBe('A');
  });

  it('needs 2 to 10 options', () => {
    expect(createPoll({ options: [] }, NOW).ok).toBe(false);
    expect(createPoll({ options: ['only'] }, NOW).ok).toBe(false);
    expect(createPoll({ options: Array.from({ length: 10 }, (_, i) => `o${i}`) }, NOW).ok).toBe(true);
    expect(createPoll({ options: Array.from({ length: 11 }, (_, i) => `o${i}`) }, NOW).ok).toBe(false);
  });

  it('refuses an empty option and an over-long one', () => {
    expect(createPoll({ options: ['A', '  '] }, NOW).ok).toBe(false);
    expect(createPoll({ options: ['A', 'x'.repeat(POLL_MAX_OPTION_CHARS)] }, NOW).ok).toBe(true);
    expect(createPoll({ options: ['A', 'x'.repeat(POLL_MAX_OPTION_CHARS + 1)] }, NOW).ok).toBe(false);
  });

  it('refuses duplicate options, case-insensitively and after trimming', () => {
    expect(createPoll({ options: ['Yes', 'yes'] }, NOW).ok).toBe(false);
    expect(createPoll({ options: ['Yes', ' Yes '] }, NOW).ok).toBe(false);
    expect(createPoll({ options: ['Yes', 'No'] }, NOW).ok).toBe(true);
  });

  it('accepts a close time in the future up to 30 days, nothing else', () => {
    const at = (ms: number) => new Date(NOW.getTime() + ms);
    expect(createPoll({ options: ['A', 'B'], closesAt: at(60_000) }, NOW).ok).toBe(true);
    expect(createPoll({ options: ['A', 'B'], closesAt: at(POLL_MAX_OPEN_MS) }, NOW).ok).toBe(true);
    expect(createPoll({ options: ['A', 'B'], closesAt: at(POLL_MAX_OPEN_MS + 1) }, NOW).ok).toBe(false);
    expect(createPoll({ options: ['A', 'B'], closesAt: at(0) }, NOW).ok).toBe(false);
    expect(createPoll({ options: ['A', 'B'], closesAt: at(-1000) }, NOW).ok).toBe(false);
    expect(createPoll({ options: ['A', 'B'], closesAt: new Date('nope') }, NOW).ok).toBe(false);
  });

  it('answers INVALID', () => {
    const result = createPoll({ options: ['A'] }, NOW);
    expect(!result.ok && result.error.code).toBe(ErrorCode.Invalid);
  });
});

describe('isPollClosed', () => {
  it('is open with neither a close time nor a manual close', () => {
    expect(isPollClosed(poll(), NOW)).toBe(false);
  });
  it('is closed by hand, whatever the time', () => {
    expect(isPollClosed(poll({ closedAt: new Date('2026-05-01T00:00:00Z') }), NOW)).toBe(true);
  });
  it('is closed from its close time on, and open just before', () => {
    const closesAt = new Date('2026-06-01T10:00:00Z');
    expect(isPollClosed(poll({ closesAt }), new Date(closesAt.getTime() - 1))).toBe(false);
    expect(isPollClosed(poll({ closesAt }), closesAt)).toBe(true);
    expect(isPollClosed(poll({ closesAt }), new Date(closesAt.getTime() + 1))).toBe(true);
  });
});

describe('voteForOptions — single choice is enforced here, not by the database (D-105)', () => {
  it('accepts one option on a single-choice poll', () => {
    expect(voteForOptions(poll(), ['o2'])).toEqual({ ok: true, value: ['o2'] });
  });

  it('refuses two options on a single-choice poll', () => {
    const result = voteForOptions(poll(), ['o1', 'o2']);
    expect(result.ok).toBe(false);
    expect(!result.ok && result.error.code).toBe(ErrorCode.Invalid);
  });

  it('accepts several on a multiple-choice poll, returned in the poll order', () => {
    expect(voteForOptions(poll({ multiple: true }), ['o3', 'o1'])).toEqual({ ok: true, value: ['o1', 'o3'] });
  });

  it('accepts an empty list on either kind: it withdraws the vote', () => {
    expect(voteForOptions(poll(), [])).toEqual({ ok: true, value: [] });
    expect(voteForOptions(poll({ multiple: true }), [])).toEqual({ ok: true, value: [] });
  });

  it('refuses an option the poll does not have, and a repeated one', () => {
    expect(voteForOptions(poll(), ['o9']).ok).toBe(false);
    expect(voteForOptions(poll({ multiple: true }), ['o1', 'o9']).ok).toBe(false);
    expect(voteForOptions(poll({ multiple: true }), ['o1', 'o1']).ok).toBe(false);
  });
});
