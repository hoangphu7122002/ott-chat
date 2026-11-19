import { describe, expect, it } from 'vitest';
import { highestIncomingSeq, shouldAck } from './delivery-ack';
import type { ChatMessage } from './types';

const sent = (seq: number, senderId: string): ChatMessage => ({
  status: 'sent',
  id: `m-${seq}`,
  conversationId: 'c-1',
  senderId,
  kind: 'text',
  body: `message ${seq}`,
  senderDisplayName: null,
  clientMsgId: `client-${seq}`,
  seq,
  createdAt: '2026-01-01T00:00:00.000Z',
});

describe('highestIncomingSeq', () => {
  it('is the highest seq somebody else sent, whatever order they arrive in', () => {
    expect(highestIncomingSeq([sent(7, 'an'), sent(9, 'bo'), sent(8, 'an')], 'me')).toBe(9);
  });

  it('leaves the caller’s own messages out: the device wrote them, it was not delivered them', () => {
    expect(highestIncomingSeq([sent(7, 'an'), sent(9, 'me')], 'me')).toBe(7);
    expect(highestIncomingSeq([sent(9, 'me')], 'me')).toBeNull();
  });

  it('is null for nothing, and for a message with no seq yet', () => {
    const sending: ChatMessage = {
      status: 'sending',
      conversationId: 'c-1',
      senderId: 'an',
      kind: 'text',
      body: 'x',
      clientMsgId: 'x',
      createdAt: '2026-01-01T00:00:00.000Z',
    };
    expect(highestIncomingSeq([], 'me')).toBeNull();
    expect(highestIncomingSeq([sending], 'me')).toBeNull();
  });
});

describe('shouldAck', () => {
  it('only moves forward', () => {
    expect(shouldAck(5, 4)).toBe(true);
    expect(shouldAck(5, 5)).toBe(false);
    expect(shouldAck(3, 5)).toBe(false);
    expect(shouldAck(null, 0)).toBe(false);
  });
});
