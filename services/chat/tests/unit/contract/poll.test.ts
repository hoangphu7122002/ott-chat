import { describe, expect, it } from 'vitest';
import { isPollClosed, tallyPoll, type PollDto } from '@chat/contract/api/poll.js';

const base = (over: Partial<PollDto> = {}): PollDto => ({
  multiple: false,
  anonymous: false,
  options: [
    { id: 'o1', text: 'A', count: 0, mine: false },
    { id: 'o2', text: 'B', count: 0, mine: false },
  ],
  voterCount: 0,
  ...over,
});

describe('tallyPoll (FR-5.17)', () => {
  it('counts votes per option, marks the viewer, and lists voters on an open poll', () => {
    const result = tallyPoll(
      base(),
      [
        { userId: 'u1', optionId: 'o1' },
        { userId: 'u2', optionId: 'o1' },
        { userId: 'u3', optionId: 'o2' },
      ],
      'u2',
    );
    expect(result.voterCount).toBe(3);
    expect(result.options).toEqual([
      { id: 'o1', text: 'A', count: 2, mine: true, voterIds: ['u1', 'u2'] },
      { id: 'o2', text: 'B', count: 1, mine: false, voterIds: ['u3'] },
    ]);
  });

  it('is per viewer: the same votes read differently for each', () => {
    const votes = [{ userId: 'u1', optionId: 'o1' }];
    expect(tallyPoll(base(), votes, 'u1').options[0]?.mine).toBe(true);
    expect(tallyPoll(base(), votes, 'u2').options[0]?.mine).toBe(false);
  });

  it('never carries who voted on an anonymous poll — not even for the voter', () => {
    const result = tallyPoll(
      base({ anonymous: true }),
      [
        { userId: 'u1', optionId: 'o1' },
        { userId: 'u2', optionId: 'o2' },
      ],
      'u1',
    );
    expect(result.options.map((o) => o.count)).toEqual([1, 1]);
    expect(result.options[0]?.mine).toBe(true);
    for (const option of result.options) expect(option).not.toHaveProperty('voterIds');
    expect(JSON.stringify(result)).not.toContain('u2');
  });

  it('counts a person once per option and once in voterCount, however many rows', () => {
    const result = tallyPoll(
      base({ multiple: true }),
      [
        { userId: 'u1', optionId: 'o1' },
        { userId: 'u1', optionId: 'o1' },
        { userId: 'u1', optionId: 'o2' },
      ],
      'u1',
    );
    expect(result.voterCount).toBe(1);
    expect(result.options.map((o) => o.count)).toEqual([1, 1]);
  });

  it('ignores a vote for an option the poll does not have', () => {
    const result = tallyPoll(base(), [{ userId: 'u1', optionId: 'o9' }], 'u1');
    expect(result.voterCount).toBe(0);
    expect(result.options.every((o) => o.count === 0)).toBe(true);
  });

  it('keeps the definition: flags, close times and option text', () => {
    const closed = base({
      multiple: true,
      closesAt: '2026-06-02T00:00:00.000Z',
      closedAt: '2026-06-01T00:00:00.000Z',
    });
    const result = tallyPoll(closed, [], 'u1');
    expect(result).toMatchObject({ multiple: true, closesAt: closed.closesAt, closedAt: closed.closedAt });
  });
});

describe('isPollClosed', () => {
  const at = Date.parse('2026-06-01T10:00:00Z');
  it('is closed by hand, or from the scheduled time on', () => {
    expect(isPollClosed({}, at)).toBe(false);
    expect(isPollClosed({ closedAt: '2026-05-01T00:00:00Z' }, at)).toBe(true);
    expect(isPollClosed({ closesAt: '2026-06-01T10:00:01Z' }, at)).toBe(false);
    expect(isPollClosed({ closesAt: '2026-06-01T10:00:00Z' }, at)).toBe(true);
  });
});
