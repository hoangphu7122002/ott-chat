// Run: pnpm exec vitest run clients/web/src/modules/chat/model/follow.test.ts
import { describe, expect, it } from 'vitest';
import { appendedOwnMessage, shouldFollowBottom } from './follow';
import type { ChatMessage } from './types';

function msg(clientMsgId: string, senderId: string): ChatMessage {
  return {
    status: 'sending',
    clientMsgId,
    conversationId: 'conv',
    senderId,
    kind: 'text',
    body: 'x',
    createdAt: '2026-01-01T10:00:00.000Z',
  };
}

describe('shouldFollowBottom', () => {
  it('follows when the reader was near the bottom', () => {
    expect(shouldFollowBottom({ nearBottom: true, prependPending: false, appendedOwn: false })).toBe(true);
  });

  it('does not yank a reader who scrolled up', () => {
    expect(shouldFollowBottom({ nearBottom: false, prependPending: false, appendedOwn: false })).toBe(false);
  });

  it('always follows the reader’s own new message', () => {
    expect(shouldFollowBottom({ nearBottom: false, prependPending: false, appendedOwn: true })).toBe(true);
  });

  it('never follows while a prepended page is being restored', () => {
    expect(shouldFollowBottom({ nearBottom: true, prependPending: true, appendedOwn: true })).toBe(false);
  });
});

describe('appendedOwnMessage', () => {
  it('is true when a new newest message is mine', () => {
    expect(appendedOwnMessage('a', [msg('a', 'them'), msg('b', 'me')], 'me')).toBe(true);
  });

  it('is false when the newest is unchanged or somebody else’s', () => {
    expect(appendedOwnMessage('b', [msg('a', 'them'), msg('b', 'me')], 'me')).toBe(false);
    expect(appendedOwnMessage('a', [msg('a', 'me'), msg('b', 'them')], 'me')).toBe(false);
  });

  it('is false on the first look at a thread', () => {
    expect(appendedOwnMessage(null, [msg('a', 'me')], 'me')).toBe(false);
    expect(appendedOwnMessage('a', [], 'me')).toBe(false);
  });
});
