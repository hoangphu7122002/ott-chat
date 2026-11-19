// Run: pnpm exec vitest run --config vitest.unit.config.ts clients/web/src/stores/messagesStore.test.ts
import { beforeEach, describe, expect, it } from 'vitest';
import type { SentMessage } from '@web/modules/chat/model/types';
import { useMessagesStore } from './messagesStore';

function sent(overrides: Partial<SentMessage> = {}): SentMessage {
  return {
    status: 'sent',
    id: 'm1',
    conversationId: 'c1',
    senderId: 'u2',
    kind: 'text',
    body: 'hi',
    senderDisplayName: null,
    clientMsgId: 'client-1',
    seq: 1,
    createdAt: '2026-09-28T00:00:00.000Z',
    reactions: [],
    ...overrides,
  };
}

function shown(): SentMessage['reactions'] {
  const message = useMessagesStore.getState().byConversation.c1?.messages[0];
  return message?.status === 'sent' ? message.reactions : undefined;
}

describe('messagesStore reaction intents (Q-9, Q-10)', () => {
  beforeEach(() => {
    useMessagesStore.getState().reset();
    useMessagesStore.getState().mergeMessages('c1', [sent()]);
  });

  it('Q-10: a page older than the PUT in flight lands under the tap, not over it', () => {
    const store = useMessagesStore.getState();
    expect(store.tapReaction('c1', 'm1', 'angry')).toEqual({ code: 'angry' });

    store.mergeMessages('c1', [sent({ reactions: [] })]);

    expect(shown()).toEqual([{ code: 'angry', count: 1, mine: true }]);
  });

  it('Q-9: a second tap in flight is shown, and sent once the first settles', () => {
    const store = useMessagesStore.getState();
    store.tapReaction('c1', 'm1', 'heart');
    expect(store.tapReaction('c1', 'm1', 'haha')).toBeNull();
    expect(shown()).toEqual([{ code: 'haha', count: 1, mine: true }]);

    expect(store.settleReaction('c1', 'm1', true)).toEqual({ send: { code: 'haha' }, resync: false });
    expect(store.settleReaction('c1', 'm1', true)).toEqual({ send: null, resync: false });
    expect(shown()).toEqual([{ code: 'haha', count: 1, mine: true }]);
    expect(useMessagesStore.getState().reactionIntents.c1).toEqual({});
  });

  it('a failure reverts to what the server last said and asks for a sync', () => {
    const store = useMessagesStore.getState();
    store.tapReaction('c1', 'm1', 'wow');
    store.mergeMessages('c1', [sent({ reactions: [{ code: 'heart', count: 1, mine: false }] })]);

    expect(store.settleReaction('c1', 'm1', false)).toEqual({ send: null, resync: true });
    expect(shown()).toEqual([{ code: 'heart', count: 1, mine: false }]);
  });

  it('with no request in flight, what the server says is shown as is', () => {
    useMessagesStore
      .getState()
      .mergeMessages('c1', [sent({ reactions: [{ code: 'sad', count: 3, mine: false }] })]);

    expect(shown()).toEqual([{ code: 'sad', count: 3, mine: false }]);
  });

  it('a settle after sign-out does nothing', () => {
    const store = useMessagesStore.getState();
    store.tapReaction('c1', 'm1', 'heart');
    store.reset();

    expect(store.settleReaction('c1', 'm1', true)).toEqual({ send: null, resync: false });
    expect(useMessagesStore.getState().byConversation).toEqual({});
  });
});

describe('messagesStore retraction frame (BUG-009, FR-5.6)', () => {
  const RETRACTED_AT = '2026-11-19T10:00:00.000Z';

  beforeEach(() => {
    useMessagesStore.getState().reset();
    useMessagesStore.getState().mergeMessages('c1', [sent({ body: 'secret' })]);
  });

  it('a pushed retracted copy replaces what the recipient holds: same id, no body, no duplicate', () => {
    // The `message` frame realtime sends for MessageRetracted: the HTTP DTO, retractedAt set, body withheld.
    useMessagesStore.getState().mergeMessages('c1', [sent({ body: '', retractedAt: RETRACTED_AT })]);

    const messages = useMessagesStore.getState().byConversation.c1?.messages ?? [];
    expect(messages).toHaveLength(1);
    const only = messages[0];
    expect(only?.status === 'sent' && only.retractedAt).toBe(RETRACTED_AT);
    expect(only?.status === 'sent' && only.body).toBe('');
  });

  it('applying the same retraction frame twice changes nothing (redelivery)', () => {
    const frame = sent({ body: '', retractedAt: RETRACTED_AT });
    useMessagesStore.getState().mergeMessages('c1', [frame]);
    useMessagesStore.getState().mergeMessages('c1', [frame]);

    expect(useMessagesStore.getState().byConversation.c1?.messages).toEqual([frame]);
  });
});
