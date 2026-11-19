// Run: pnpm exec vitest run clients/web/src/modules/chat/hooks/livePush.test.ts
import { beforeEach, describe, expect, it } from 'vitest';
import type { MessageDto, ReplyToDto } from '@chat/contract/api/message';
import type { ApiResult } from '@web/api';
import { useMessagesStore } from '@web/stores/messagesStore';
import type { ChatService } from '@web/modules/chat/services/chatService';
import type { SentMessage } from '@web/modules/chat/model/types';
import { buildQuote } from '@web/modules/chat/model/reply-quote';
import { applyPushedMessage } from './livePush';

const dto = (overrides: Partial<MessageDto> = {}): MessageDto => ({
  id: 'm1',
  conversationId: 'c1',
  senderId: 'u1',
  senderDisplayName: null,
  kind: 'text',
  body: 'hi',
  clientMsgId: 'client-1',
  seq: 900,
  createdAt: '2026-09-28T00:00:00.000Z',
  ...overrides,
});
const sent = (overrides: Partial<MessageDto> = {}): SentMessage => ({ ...dto(overrides), status: 'sent' });

const original = {
  seq: 12,
  senderId: 'u2',
  senderDisplayName: 'An',
  kind: 'text' as const,
  preview: 'the quoted body',
  retracted: false,
};
const blanked: ReplyToDto = { messageId: 'm0', original: null };

function service(page: readonly MessageDto[] | 'fail') {
  const calls: Array<[string, number | null, number]> = [];
  const chat = new Proxy({} as ChatService, {
    get: (_t, name) => {
      if (name !== 'getMessages') throw new Error(`unexpected call: ${String(name)}`);
      return async (id: string, before: number | null, limit: number): Promise<ApiResult<unknown>> => {
        calls.push([id, before, limit]);
        return page === 'fail'
          ? { ok: false, error: { code: 'network', message: 'offline' } }
          : { ok: true, value: { items: page, nextBeforeSeq: null } };
      };
    },
  });
  return { chat, calls };
}

const held = () => useMessagesStore.getState().byConversation['c1']?.messages ?? [];

beforeEach(() => {
  useMessagesStore.getState().reset();
});

describe('applyPushedMessage (BUG-014)', () => {
  it('does not claim the history is complete for a conversation first met as a push', async () => {
    await applyPushedMessage(service([]).chat, sent());
    expect(useMessagesStore.getState().byConversation['c1']?.nextBeforeSeq).toBe(900);
  });

  it('leaves the cursor alone for a conversation the store already knows', async () => {
    useMessagesStore.getState().mergeMessages('c1', [sent({ id: 'm0', seq: 850 })]);
    useMessagesStore.getState().setNextBeforeSeq('c1', 800);
    await applyPushedMessage(service([]).chat, sent());
    expect(useMessagesStore.getState().byConversation['c1']?.nextBeforeSeq).toBe(800);
  });

  it('heals a reply whose pushed quote was blanked, from the per-reader read of that one message', async () => {
    const { chat, calls } = service([dto({ replyTo: { messageId: 'm0', original } })]);

    await applyPushedMessage(chat, sent({ replyTo: blanked }));

    expect(calls).toEqual([['c1', 901, 1]]);
    const reply = held().find((m) => m.status === 'sent' && m.id === 'm1');
    const pointer = reply?.status === 'sent' ? reply.replyTo : undefined;
    expect(pointer?.original).toEqual(original);
    const quote = buildQuote(pointer ?? blanked, []);
    expect(quote.senderName).toBe('An');
    expect(quote.body).toEqual({ kind: 'text', text: 'the quoted body' });
  });

  it('keeps the push when the read fails or the reader still may not see the original', async () => {
    await applyPushedMessage(service('fail').chat, sent({ replyTo: blanked }));
    await applyPushedMessage(service([dto({ replyTo: blanked })]).chat, sent({ replyTo: blanked }));
    expect(held()).toHaveLength(1);
    expect(buildQuote(blanked, held()).body.kind).toBe('unavailable');
  });

  it('asks for nothing when the push already carries the quote, or is not a reply', async () => {
    const withQuote = service([]);
    await applyPushedMessage(withQuote.chat, sent({ replyTo: { messageId: 'm0', original } }));
    const plain = service([]);
    await applyPushedMessage(plain.chat, sent({ id: 'm2', seq: 901 }));
    expect(withQuote.calls).toEqual([]);
    expect(plain.calls).toEqual([]);
  });
});
