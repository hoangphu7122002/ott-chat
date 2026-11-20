import { describe, expect, it } from 'vitest';
import type { ConversationDto } from '@chat/contract/api/conversation';
import type { MessageDto } from '@chat/contract/api/message';
import {
  badgeIsLoud,
  canCopyText,
  canForward,
  canPin,
  forwardTargets,
  isArchived,
  isMarkedUnread,
  pinPreview,
  pinSignal,
  splitArchived,
  visiblePin,
} from './message-actions';
import type { ChatMessage, SentMessage } from './types';

const sent = (overrides: Partial<MessageDto> = {}): SentMessage => ({
  status: 'sent',
  id: 'm1',
  conversationId: 'c1',
  senderId: 'u1',
  senderDisplayName: 'An',
  kind: 'text',
  body: 'hello',
  clientMsgId: 'cm1',
  seq: 1,
  createdAt: '2026-01-01T00:00:00.000Z',
  ...overrides,
});

const conversation = (overrides: Partial<ConversationDto> = {}): ConversationDto => ({
  id: 'c1',
  kind: 'group',
  name: 'G',
  avatarUrl: null,
  ownerId: null,
  createdAt: '2026-01-01T00:00:00.000Z',
  lastMessageAt: null,
  lastMessagePreview: null,
  lastMessageSenderId: null,
  lastMessageSenderDisplayName: null,
  unreadCount: 0,
  peerUserId: null,
  peerDisplayName: null,
  ...overrides,
});

describe('what a message offers', () => {
  it('copies only text that exists', () => {
    expect(canCopyText(sent())).toBe(true);
    expect(canCopyText(sent({ body: '' }))).toBe(false);
    expect(canCopyText(sent({ kind: 'image', body: '' }))).toBe(false);
  });

  it('forwards any standing message, text or attachment', () => {
    expect(canForward(sent())).toBe(true);
    expect(canForward(sent({ kind: 'image', body: '' }))).toBe(true);
  });

  it('offers nothing on a retraction, a system line, or a message still sending', () => {
    const retracted = sent({ retractedAt: '2026-01-02T00:00:00.000Z', body: '' });
    expect(canForward(retracted)).toBe(false);
    expect(canCopyText(retracted)).toBe(false);
    expect(canForward(sent({ kind: 'system', body: '' }))).toBe(false);

    const sending: ChatMessage = {
      status: 'sending',
      clientMsgId: 'x',
      conversationId: 'c1',
      senderId: 'u1',
      kind: 'text',
      body: 'hi',
      createdAt: '2026-01-01T00:00:00.000Z',
    };
    expect(canForward(sending)).toBe(false);
    expect(canCopyText(sending)).toBe(false);
  });
});

describe('pinPreview', () => {
  it('quotes text on one line', () => {
    expect(pinPreview(sent({ body: '  line one\n\n   line two ' }))).toEqual({
      kind: 'text',
      text: 'line one line two',
    });
  });

  it('names an attachment by its kind, as a catalogue key', () => {
    expect(pinPreview(sent({ kind: 'image', body: '' }))).toEqual({ kind: 'image', key: 'pin.kind.image' });
    expect(pinPreview(sent({ kind: 'video', body: '' }))).toEqual({ kind: 'video', key: 'pin.kind.video' });
    expect(pinPreview(sent({ kind: 'document', body: '' }))).toEqual({
      kind: 'document',
      key: 'pin.kind.document',
    });
  });
});

describe('pinSignal — the cue to read the pin again', () => {
  const line = (id: string, type: 'message_pinned' | 'message_unpinned'): SentMessage =>
    sent({
      id,
      kind: 'system',
      body: '',
      system: type === 'message_pinned' ? { type, actorId: 'u1', messageId: 'm1' } : { type, actorId: 'u1' },
    });

  it('is empty when the thread has no pin line', () => {
    expect(pinSignal([sent()])).toBe('');
    expect(pinSignal([])).toBe('');
  });

  it('is the newest pin or unpin line, so a new one changes it', () => {
    const first = line('p1', 'message_pinned');
    const second = line('p2', 'message_unpinned');
    expect(pinSignal([first])).toBe('p1');
    expect(pinSignal([first, sent({ id: 'chat' }), second])).toBe('p2');
  });

  it('ignores other system lines', () => {
    const renamed = sent({
      id: 'r',
      kind: 'system',
      body: '',
      system: { type: 'renamed', actorId: 'u1', name: 'X' },
    });
    expect(pinSignal([renamed])).toBe('');
  });
});

describe('visiblePin', () => {
  it('shows the fetched pin', () => {
    const pinned = sent({ id: 'm9' });
    expect(visiblePin(pinned, [])).toBe(pinned);
    expect(visiblePin(null, [pinned])).toBeNull();
  });

  it('hides a pin the held thread already knows was retracted', () => {
    const pinned = sent({ id: 'm9' });
    const retracted = sent({ id: 'm9', retractedAt: '2026-01-02T00:00:00.000Z', body: '' });
    expect(visiblePin(pinned, [retracted])).toBeNull();
    expect(visiblePin(retracted, [])).toBeNull();
  });

  it('FR-5.12 — shows the pinned message as the held thread now has it, so an edit reaches the bar', () => {
    const pinned = sent({ id: 'm9', body: 'meet at 7' });
    const edited = sent({ id: 'm9', body: 'meet at 8', editedAt: '2026-01-02T00:00:00.000Z' });

    const shown = visiblePin(pinned, [edited]);

    expect(shown?.body).toBe('meet at 8');
    expect(shown?.editedAt).toBe('2026-01-02T00:00:00.000Z');
  });
});

describe('forwardTargets', () => {
  it('is every conversation but the one the message is in', () => {
    const list = [conversation({ id: 'a' }), conversation({ id: 'b' }), conversation({ id: 'c' })];
    expect(forwardTargets(list, 'b').map((c) => c.id)).toEqual(['a', 'c']);
  });
});

describe('badgeIsLoud', () => {
  it('is loud for an unread, unmuted conversation only', () => {
    expect(badgeIsLoud(conversation({ unreadCount: 3 }))).toBe(true);
    expect(badgeIsLoud(conversation({ unreadCount: 0 }))).toBe(false);
    expect(badgeIsLoud(conversation({ unreadCount: 3, mutedAt: '2026-01-01T00:00:00.000Z' }))).toBe(false);
  });
});

describe('pinPreview for a voice message (FR-5.14)', () => {
  const voice = (durationMs?: number) =>
    sent({
      kind: 'audio',
      body: '',
      media: {
        key: 'k',
        contentType: 'audio/webm',
        sizeBytes: 1,
        ...(durationMs === undefined ? {} : { durationMs }),
      },
    });

  it("names it as a voice message, with the sender's own length when the message carries one", () => {
    expect(pinPreview(voice(34_000))).toEqual({ kind: 'audio', key: 'pin.kind.audio', durationMs: 34_000 });
    expect(pinPreview(voice())).toEqual({ kind: 'audio', key: 'pin.kind.audio' });
  });
});

describe('archive and mark-unread (FR-2.11)', () => {
  it('reads the two flags off the row', () => {
    expect(isArchived(conversation())).toBe(false);
    expect(isArchived(conversation({ archivedAt: '2026-01-01T00:00:00.000Z' }))).toBe(true);
    expect(isMarkedUnread(conversation({ markedUnreadAt: '2026-01-01T00:00:00.000Z' }))).toBe(true);
  });

  it('splits the list in two sections, keeping the server order in each', () => {
    const list = [
      conversation({ id: 'a' }),
      conversation({ id: 'b', archivedAt: '2026-01-01T00:00:00.000Z' }),
      conversation({ id: 'c' }),
      conversation({ id: 'd', archivedAt: '2026-01-02T00:00:00.000Z' }),
    ];
    const { main, archived } = splitArchived(list);
    expect(main.map((c) => c.id)).toEqual(['a', 'c']);
    expect(archived.map((c) => c.id)).toEqual(['b', 'd']);
  });
});

describe('polls (FR-5.17)', () => {
  const poll = sent({ kind: 'poll', body: 'Lunch?' });

  it('are not forwarded — the server cannot copy one — but can be pinned', () => {
    expect(canForward(poll)).toBe(false);
    expect(canPin(poll)).toBe(true);
    expect(canForward(sent())).toBe(true);
  });

  it('preview in the pinned bar is the question', () => {
    expect(pinPreview(poll)).toEqual({ kind: 'poll', key: 'pin.kind.poll', text: 'Lunch?' });
  });
});
