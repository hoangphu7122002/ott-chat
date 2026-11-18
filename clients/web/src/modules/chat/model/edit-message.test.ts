import { describe, expect, it } from 'vitest';
import { EDIT_WINDOW_MS } from '@chat/contract/api/message';
import { applyEdit, canEdit, isEdited, isUnchanged } from './edit-message';
import type { ChatMessage, SentMessage } from './types';

const SENT_AT = new Date('2026-11-18T10:00:00.000Z').getTime();

const sent = (over: Partial<SentMessage> = {}): SentMessage => ({
  status: 'sent',
  id: 'm1',
  conversationId: 'c1',
  senderId: 'u-an',
  senderDisplayName: 'An',
  kind: 'text',
  body: 'meet at 7',
  clientMsgId: 'x',
  seq: 1,
  createdAt: new Date(SENT_AT).toISOString(),
  ...over,
});

describe('canEdit (FR-5.12)', () => {
  it('is offered to the sender of a live text message inside the window', () => {
    expect(canEdit(sent(), true, SENT_AT + 60_000)).toBe(true);
  });

  it('is still offered exactly at the end of the window, and gone a millisecond later', () => {
    expect(canEdit(sent(), true, SENT_AT + EDIT_WINDOW_MS)).toBe(true);
    expect(canEdit(sent(), true, SENT_AT + EDIT_WINDOW_MS + 1)).toBe(false);
  });

  it('uses the window it is given', () => {
    expect(canEdit(sent(), true, SENT_AT + 11_000, 10_000)).toBe(false);
  });

  it('is never offered on someone else’s message', () => {
    expect(canEdit(sent(), false, SENT_AT + 1000)).toBe(false);
  });

  it('is never offered on a photo, a retraction or a system line', () => {
    expect(canEdit(sent({ kind: 'image', body: '' }), true, SENT_AT + 1000)).toBe(false);
    expect(canEdit(sent({ retractedAt: '2026-11-18T10:00:30.000Z' }), true, SENT_AT + 1000)).toBe(false);
    expect(canEdit(sent({ kind: 'system', body: '' }), true, SENT_AT + 1000)).toBe(false);
  });

  it('is never offered on a copy the server has not stored yet', () => {
    const sending: ChatMessage = {
      status: 'sending',
      clientMsgId: 'x',
      conversationId: 'c1',
      senderId: 'u-an',
      kind: 'text',
      body: 'hi',
      createdAt: new Date(SENT_AT).toISOString(),
    };
    expect(canEdit(sending, true, SENT_AT + 1000)).toBe(false);
  });

  it('is not offered when the send time is unreadable', () => {
    expect(canEdit(sent({ createdAt: 'not a date' }), true, SENT_AT)).toBe(false);
  });
});

describe('isEdited', () => {
  it('is true for a message with editedAt', () => {
    expect(isEdited(sent({ editedAt: '2026-11-18T10:02:00.000Z' }))).toBe(true);
  });

  it('is false for a message never edited', () => {
    expect(isEdited(sent())).toBe(false);
  });

  it('is false once retracted, even if both fields reached the client', () => {
    expect(
      isEdited(sent({ editedAt: '2026-11-18T10:02:00.000Z', retractedAt: '2026-11-18T10:03:00.000Z' })),
    ).toBe(false);
  });
});

describe('isUnchanged', () => {
  it('ignores surrounding whitespace', () => {
    expect(isUnchanged('meet at 7', '  meet at 7\n')).toBe(true);
  });

  it('sees a real change', () => {
    expect(isUnchanged('meet at 7', 'meet at 8')).toBe(false);
  });
});

describe('applyEdit', () => {
  it('lays the server’s answer over the held message, keeping what the answer omits (reactions)', () => {
    const held = sent({ reactions: [{ code: 'heart', count: 1, mine: true }] });
    const { reactions, ...answer } = { ...held, body: 'meet at 8', editedAt: '2026-11-18T10:02:00.000Z' };
    void reactions;

    const merged = applyEdit(held, answer);

    expect(merged.body).toBe('meet at 8');
    expect(merged.editedAt).toBe('2026-11-18T10:02:00.000Z');
    expect(merged.reactions).toEqual([{ code: 'heart', count: 1, mine: true }]);
    expect(merged.status).toBe('sent');
  });

  it('drops the stale mentions when the answer has none: the new text no longer names anybody', () => {
    const held = sent({ body: 'hi @An', mentions: [{ userId: 'u-an', start: 3, length: 3 }] });
    const { mentions, ...answer } = { ...held, body: 'hi there', editedAt: '2026-11-18T10:02:00.000Z' };
    void mentions;

    expect(applyEdit(held, answer).mentions).toBeUndefined();
  });

  it('takes the new mentions when the answer has them', () => {
    const held = sent({ body: 'hi' });
    const answer = { ...held, body: 'hi @An', mentions: [{ userId: 'u-an', start: 3, length: 3 }] };

    expect(applyEdit(held, answer).mentions).toEqual([{ userId: 'u-an', start: 3, length: 3 }]);
  });
});
