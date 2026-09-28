// Run: pnpm exec vitest run clients/web/src/modules/chat/model/retraction.test.ts
import { describe, expect, it } from 'vitest';
import { canRetract } from './retraction';
import type { SendingMessage, SentMessage } from './types';

const sent: SentMessage = {
  status: 'sent',
  id: 'm1',
  conversationId: 'c1',
  senderId: 'me',
  senderDisplayName: null,
  kind: 'text',
  body: 'hi',
  clientMsgId: 'k1',
  seq: 1,
  createdAt: '2026-01-01T00:00:00.000Z',
};

const sending: SendingMessage = {
  status: 'sending',
  clientMsgId: 'k2',
  conversationId: 'c1',
  senderId: 'me',
  kind: 'text',
  body: 'hi',
  createdAt: '2026-01-01T00:00:00.000Z',
};

describe('canRetract (FR-5.6)', () => {
  it('offers retract on my own stored message', () => {
    expect(canRetract(sent, true)).toBe(true);
  });

  it('never on someone else’s message', () => {
    expect(canRetract(sent, false)).toBe(false);
  });

  it('never on a message still sending — it has no id yet', () => {
    expect(canRetract(sending, true)).toBe(false);
  });

  it('never twice', () => {
    expect(canRetract({ ...sent, retractedAt: '2026-01-01T00:01:00.000Z' }, true)).toBe(false);
  });
});
