import { describe, expect, it } from 'vitest';
import { POLL_LIMITS } from '@chat/contract/api/poll';
import type { PollDto } from '@chat/contract/api/poll';
import {
  buildPollMessage,
  canClosePoll,
  checkPollForm,
  nextChoice,
  optionPercent,
  pollFromRequest,
  pollPatch,
  withMyChoice,
} from './poll';
import type { PollFormValues } from './poll';
import type { SentMessage } from './types';

const NOW = Date.parse('2026-11-20T10:00:00');

const form = (overrides: Partial<PollFormValues> = {}): PollFormValues => ({
  question: 'Lunch?',
  options: ['Pho', 'Bun', ''],
  multiple: false,
  anonymous: false,
  closesAtLocal: '',
  ...overrides,
});

const poll = (overrides: Partial<PollDto> = {}): PollDto => ({
  multiple: false,
  anonymous: false,
  voterCount: 3,
  options: [
    { id: 'o1', text: 'A', count: 2, mine: true, voterIds: ['me', 'u2'] },
    { id: 'o2', text: 'B', count: 1, mine: false, voterIds: ['u3'] },
    { id: 'o3', text: 'C', count: 0, mine: false, voterIds: [] },
  ],
  ...overrides,
});

describe('checkPollForm', () => {
  it('accepts a question with two filled options, ignoring blank rows', () => {
    expect(checkPollForm(form(), NOW)).toEqual({ valid: true, issues: [] });
  });

  it('needs a question within the limit', () => {
    expect(checkPollForm(form({ question: '   ' }), NOW).issues).toContain('question.empty');
    const long = 'x'.repeat(POLL_LIMITS.maxQuestionChars + 1);
    expect(checkPollForm(form({ question: long }), NOW).issues).toContain('question.tooLong');
    expect(checkPollForm(form({ question: 'x'.repeat(POLL_LIMITS.maxQuestionChars) }), NOW).valid).toBe(true);
  });

  it('needs 2..10 distinct options of bounded length', () => {
    expect(checkPollForm(form({ options: ['Pho', ' '] }), NOW).issues).toContain('options.tooFew');
    expect(checkPollForm(form({ options: ['Pho', 'pho'] }), NOW).issues).toContain('options.duplicate');
    const tooLong = ['a', 'b'.repeat(POLL_LIMITS.maxOptionChars + 1)];
    expect(checkPollForm(form({ options: tooLong }), NOW).issues).toContain('options.tooLong');
  });

  it('close time must be in the future and within 30 days', () => {
    expect(checkPollForm(form({ closesAtLocal: 'soon' }), NOW).issues).toContain('closesAt.invalid');
    expect(checkPollForm(form({ closesAtLocal: '2026-11-20T09:00' }), NOW).issues).toContain('closesAt.past');
    expect(checkPollForm(form({ closesAtLocal: '2026-11-20T10:00' }), NOW).issues).toContain('closesAt.past');
    expect(checkPollForm(form({ closesAtLocal: '2027-01-20T10:00' }), NOW).issues).toContain(
      'closesAt.tooFar',
    );
    expect(checkPollForm(form({ closesAtLocal: '2026-11-25T10:00' }), NOW).valid).toBe(true);
  });
});

describe('buildPollMessage', () => {
  it('sends the question as body and only the flags that are on', () => {
    const request = buildPollMessage(form({ question: '  Lunch?  ', options: [' Pho ', '', 'Bun'] }), 'c1');
    expect(request).toEqual({
      kind: 'poll',
      body: 'Lunch?',
      clientMsgId: 'c1',
      poll: { options: ['Pho', 'Bun'] },
    });
  });

  it('carries multiple, anonymous and an ISO closesAt', () => {
    const request = buildPollMessage(
      form({ multiple: true, anonymous: true, closesAtLocal: '2026-11-21T09:30' }),
      'c2',
    );
    expect(request.poll).toMatchObject({ multiple: true, anonymous: true });
    expect(request.poll?.closesAt).toBe(new Date('2026-11-21T09:30').toISOString());
  });
});

describe('pollFromRequest', () => {
  it('draws an empty tally with the poll-local option ids', () => {
    const drawn = pollFromRequest({ options: ['x', 'y'], multiple: true });
    expect(drawn.multiple).toBe(true);
    expect(drawn.options.map((o) => [o.id, o.count, o.mine])).toEqual([
      ['o1', 0, false],
      ['o2', 0, false],
    ]);
  });
});

describe('nextChoice', () => {
  it('single choice: another option replaces, your own option withdraws', () => {
    expect(nextChoice(poll(), 'o2')).toEqual(['o2']);
    expect(nextChoice(poll(), 'o1')).toEqual([]);
    expect(nextChoice(poll({ options: poll().options.map((o) => ({ ...o, mine: false })) }), 'o3')).toEqual([
      'o3',
    ]);
  });

  it('multiple: toggles inside the set', () => {
    const multiple = poll({ multiple: true });
    expect(nextChoice(multiple, 'o2')).toEqual(['o1', 'o2']);
    expect(nextChoice(multiple, 'o1')).toEqual([]);
  });
});

describe('withMyChoice', () => {
  it('moves my vote between options and keeps the voter count', () => {
    const next = withMyChoice(poll(), ['o2'], 'me');
    expect(next.voterCount).toBe(3);
    expect(next.options.map((o) => [o.count, o.mine])).toEqual([
      [1, false],
      [2, true],
      [0, false],
    ]);
    expect(next.options[0]?.voterIds).toEqual(['u2']);
    expect(next.options[1]?.voterIds).toEqual(['u3', 'me']);
  });

  it('withdrawing lowers the voter count; a first vote raises it', () => {
    expect(withMyChoice(poll(), [], 'me').voterCount).toBe(2);
    const fresh = poll({
      voterCount: 0,
      options: poll().options.map((o) => ({ ...o, mine: false, count: 0 })),
    });
    expect(withMyChoice(fresh, ['o1', 'o2'], 'me').voterCount).toBe(1);
  });

  it('an anonymous poll never grows voterIds', () => {
    const anonymous = poll({
      anonymous: true,
      options: poll().options.map(({ voterIds: _ids, ...rest }) => {
        void _ids;
        return rest;
      }),
    });
    expect(withMyChoice(anonymous, ['o2'], 'me').options.every((o) => o.voterIds === undefined)).toBe(true);
  });
});

describe('optionPercent', () => {
  it('is a whole percent of voters and 0 with none', () => {
    expect(optionPercent(1, 3)).toBe(33);
    expect(optionPercent(3, 3)).toBe(100);
    expect(optionPercent(0, 0)).toBe(0);
  });
});

describe('pollPatch', () => {
  const message: SentMessage = {
    status: 'sent',
    id: 'm1',
    conversationId: 'c1',
    senderId: 'me',
    senderDisplayName: 'Me',
    kind: 'poll',
    body: 'q',
    clientMsgId: 'x',
    seq: 1,
    createdAt: '2026-11-20T10:00:00.000Z',
  };

  it('replaces the poll on a loaded message and ignores an unknown one', () => {
    expect(pollPatch([message], { messageId: 'm1', poll: poll() })?.poll).toEqual(poll());
    expect(pollPatch([message], { messageId: 'nope', poll: poll() })).toBeUndefined();
    expect(pollPatch([], { messageId: 'm1', poll: poll() })).toBeUndefined();
  });

  it('does not bring a retracted poll back', () => {
    const retracted = { ...message, retractedAt: '2026-11-20T11:00:00.000Z' };
    expect(pollPatch([retracted], { messageId: 'm1', poll: poll() })).toBeUndefined();
  });
});

describe('canClosePoll', () => {
  const message = { senderId: 'me' } as SentMessage;
  it('is the sender, while open', () => {
    expect(canClosePoll(message, 'me', false)).toBe(true);
    expect(canClosePoll(message, 'me', true)).toBe(false);
    expect(canClosePoll(message, 'other', false)).toBe(false);
    expect(canClosePoll(message, null, false)).toBe(false);
  });
});
