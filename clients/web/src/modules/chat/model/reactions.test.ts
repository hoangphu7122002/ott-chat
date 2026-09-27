// Run: pnpm exec vitest run clients/web/src/modules/chat/model/reactions.test.ts
// (type-only @chat/contract import, same reasoning as merge.test.ts — no --config needed.)
import { describe, expect, it } from 'vitest';
import { reactionPatch, removeMyReaction, setMyReaction } from './reactions';
import type { ReactionSummaryDto } from '@chat/contract/api/message';
import type { SentMessage } from './types';

function sent(overrides: Partial<SentMessage> = {}): SentMessage {
  return {
    status: 'sent',
    id: 'm1',
    conversationId: 'c1',
    senderId: 'u1',
    kind: 'text',
    body: 'hi',
    senderDisplayName: null,
    clientMsgId: 'client-1',
    seq: 1,
    createdAt: '2026-09-23T00:00:00.000Z',
    ...overrides,
  };
}

describe('setMyReaction', () => {
  it('adds a new entry, marked mine, when nothing has reacted with this code yet', () => {
    const result = setMyReaction([], 'heart');

    expect(result).toEqual([{ code: 'heart', count: 1, mine: true }]);
  });

  it('increments an existing code from someone else, and marks it mine too', () => {
    const current: readonly ReactionSummaryDto[] = [{ code: 'heart', count: 1, mine: false }];

    const result = setMyReaction(current, 'heart');

    expect(result).toEqual([{ code: 'heart', count: 2, mine: true }]);
  });

  it('tapping a second, different emoji replaces the first — never two reactions from the same person (FR-5.5)', () => {
    const current: readonly ReactionSummaryDto[] = [{ code: 'heart', count: 1, mine: true }];

    const result = setMyReaction(current, 'haha');

    expect(result).toEqual([{ code: 'haha', count: 1, mine: true }]);
  });

  it('dropping the mine code back to zero removes the entry rather than leaving a zero count', () => {
    const current: readonly ReactionSummaryDto[] = [{ code: 'heart', count: 1, mine: true }];

    const result = setMyReaction(current, 'haha');

    expect(result.find((r) => r.code === 'heart')).toBeUndefined();
  });

  it('replacing your own code keeps other people’s counts on the old code untouched', () => {
    const current: readonly ReactionSummaryDto[] = [
      { code: 'heart', count: 2, mine: true },
      { code: 'haha', count: 3, mine: false },
    ];

    const result = setMyReaction(current, 'haha');

    expect(result).toEqual(
      expect.arrayContaining([
        { code: 'heart', count: 1, mine: false },
        { code: 'haha', count: 4, mine: true },
      ]),
    );
  });

  it('tapping the same code you already picked is idempotent — count and mine stay put', () => {
    const current: readonly ReactionSummaryDto[] = [{ code: 'heart', count: 1, mine: true }];

    const result = setMyReaction(current, 'heart');

    expect(result).toEqual([{ code: 'heart', count: 1, mine: true }]);
  });
});

describe('removeMyReaction', () => {
  it('drops the entry entirely when the caller was the only one who reacted', () => {
    const current: readonly ReactionSummaryDto[] = [{ code: 'heart', count: 1, mine: true }];

    const result = removeMyReaction(current);

    expect(result).toEqual([]);
  });

  it('decrements and unmarks mine, but keeps the entry, when others still hold that code', () => {
    const current: readonly ReactionSummaryDto[] = [{ code: 'heart', count: 3, mine: true }];

    const result = removeMyReaction(current);

    expect(result).toEqual([{ code: 'heart', count: 2, mine: false }]);
  });

  it('is a no-op — same values back — when the caller never reacted', () => {
    const current: readonly ReactionSummaryDto[] = [{ code: 'heart', count: 1, mine: false }];

    const result = removeMyReaction(current);

    expect(result).toEqual(current);
  });

  it('leaves every other code untouched', () => {
    const current: readonly ReactionSummaryDto[] = [
      { code: 'heart', count: 1, mine: true },
      { code: 'haha', count: 5, mine: false },
    ];

    const result = removeMyReaction(current);

    expect(result).toEqual([{ code: 'haha', count: 5, mine: false }]);
  });
});

describe('reactionPatch — turning a ReactionFrame into the one thing merge() needs', () => {
  it('replaces the reactions field on the message the frame names, leaving every other field alone', () => {
    const original = sent({ id: 'm1', body: 'hi' });
    const newReactions: readonly ReactionSummaryDto[] = [{ code: 'heart', count: 1, mine: true }];

    const patched = reactionPatch([original], { messageId: 'm1', reactions: newReactions });

    expect(patched).toEqual({ ...original, reactions: newReactions });
  });

  it('returns undefined when the message is not in this list — nothing to reconcile, no stub to insert', () => {
    const patched = reactionPatch([sent({ id: 'm1' })], { messageId: 'm2', reactions: [] });

    expect(patched).toBeUndefined();
  });

  it('never matches a sending message — it has no server id yet for a frame to name', () => {
    const sending = {
      status: 'sending' as const,
      clientMsgId: 'client-1',
      conversationId: 'c1',
      senderId: 'u1',
      kind: 'text' as const,
      body: 'hi',
      createdAt: '2026-09-23T00:00:00.000Z',
    };

    const patched = reactionPatch([sending], { messageId: 'client-1', reactions: [] });

    expect(patched).toBeUndefined();
  });
});
