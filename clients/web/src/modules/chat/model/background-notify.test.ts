import { describe, expect, it } from 'vitest';
import {
  MAX_LIVE_AGE_MS,
  conversationIdFromPath,
  createSeenIds,
  notificationContent,
  openConversationFromMessage,
  shouldNotify,
} from '@web/modules/chat/model/background-notify';
import type { NotifyInput } from '@web/modules/chat/model/background-notify';

const NOW = Date.parse('2026-11-20T10:00:00Z');

const base: NotifyInput = {
  source: 'live',
  message: {
    id: 'm1',
    conversationId: 'c1',
    senderId: 'bob',
    senderDisplayName: 'Bob',
    kind: 'text',
    body: 'hello',
    createdAt: new Date(NOW - 2000).toISOString(),
  },
  myUserId: 'me',
  conversationMuted: false,
  blockedUserIds: new Set(),
  tabHidden: true,
  windowFocused: false,
  openConversationId: null,
  nowMs: NOW,
  alreadyNotified: false,
};

const withInput = (patch: Partial<NotifyInput>): NotifyInput => ({ ...base, ...patch });

describe('shouldNotify (D-190 layer 3)', () => {
  it('notifies a live message from someone else while the tab is hidden', () => {
    expect(shouldNotify(base)).toBe(true);
  });

  it('notifies when the tab is visible but the window is not focused and another thread is open', () => {
    expect(
      shouldNotify(withInput({ tabHidden: false, windowFocused: false, openConversationId: 'c2' })),
    ).toBe(true);
  });

  it('stays silent while the app is visible and focused', () => {
    expect(shouldNotify(withInput({ tabHidden: false, windowFocused: true }))).toBe(false);
    expect(shouldNotify(withInput({ tabHidden: false, windowFocused: true, openConversationId: 'c2' }))).toBe(
      false,
    );
  });

  it('stays silent when the thread is open and visible, even if the window lost focus', () => {
    expect(
      shouldNotify(withInput({ tabHidden: false, windowFocused: false, openConversationId: 'c1' })),
    ).toBe(false);
  });

  it('still notifies for the open thread when the tab is hidden', () => {
    expect(shouldNotify(withInput({ tabHidden: true, openConversationId: 'c1' }))).toBe(true);
  });

  it('never notifies for the user own message (another device)', () => {
    expect(shouldNotify(withInput({ message: { ...base.message, senderId: 'me' } }))).toBe(false);
  });

  it('never notifies while signed out', () => {
    expect(shouldNotify(withInput({ myUserId: null }))).toBe(false);
  });

  it('never notifies for a muted conversation', () => {
    expect(shouldNotify(withInput({ conversationMuted: true }))).toBe(false);
  });

  it('never notifies for a blocked sender', () => {
    expect(shouldNotify(withInput({ blockedUserIds: new Set(['bob']) }))).toBe(false);
  });

  it('never notifies for a system line', () => {
    expect(shouldNotify(withInput({ message: { ...base.message, kind: 'system' } }))).toBe(false);
  });

  it('never notifies for a sync / history replay', () => {
    expect(shouldNotify(withInput({ source: 'sync' }))).toBe(false);
  });

  it('treats an old message arriving on the socket as a replay', () => {
    const old = new Date(NOW - MAX_LIVE_AGE_MS - 1).toISOString();
    expect(shouldNotify(withInput({ message: { ...base.message, createdAt: old } }))).toBe(false);
  });

  it('does not let an unparseable timestamp block a live message', () => {
    expect(shouldNotify(withInput({ message: { ...base.message, createdAt: 'nope' } }))).toBe(true);
  });

  it('never notifies twice for one message', () => {
    expect(shouldNotify(withInput({ alreadyNotified: true }))).toBe(false);
  });
});

describe('notificationContent', () => {
  const labels = { newMessageLabel: 'New message' };

  it('uses the sender as title, the conversation as tag, and a preview as body', () => {
    expect(notificationContent(base.message, { ...labels, showPreview: true })).toEqual({
      title: 'Bob',
      body: 'hello',
      tag: 'c1',
    });
  });

  it('shows only the neutral label when previews are off', () => {
    expect(notificationContent(base.message, { ...labels, showPreview: false }).body).toBe('New message');
  });

  it('caps the preview at 100 characters on one line', () => {
    const long = { ...base.message, body: `line one\n${'x'.repeat(300)}` };
    const { body } = notificationContent(long, { ...labels, showPreview: true });
    expect([...body].length).toBeLessThanOrEqual(100);
    expect(body).not.toContain('\n');
  });

  it('does not preview a photo, and falls back to the app name without a sender name', () => {
    const photo = { ...base.message, kind: 'image', body: '', senderDisplayName: null };
    expect(notificationContent(photo, { ...labels, showPreview: true })).toEqual({
      title: 'ott-chat',
      body: 'New message',
      tag: 'c1',
    });
  });
});

describe('conversationIdFromPath', () => {
  it('reads the thread and its info drawer', () => {
    expect(conversationIdFromPath('/c/abc')).toBe('abc');
    expect(conversationIdFromPath('/c/abc/info')).toBe('abc');
  });
  it('is null off a thread', () => {
    expect(conversationIdFromPath('/')).toBeNull();
    expect(conversationIdFromPath('/contacts')).toBeNull();
    expect(conversationIdFromPath('/c/%E0%A4%A')).toBeNull();
  });
});

describe('createSeenIds', () => {
  it('reports a repeat once and forgets the oldest past capacity', () => {
    const seen = createSeenIds(3);
    expect(seen.add('a')).toBe(true);
    expect(seen.add('a')).toBe(false);
    seen.add('b');
    seen.add('c');
    seen.add('d');
    expect(seen.size).toBe(3);
    expect(seen.has('a')).toBe(false);
    expect(seen.has('d')).toBe(true);
  });
});

describe('openConversationFromMessage', () => {
  it('accepts only the click message with a safe id', () => {
    expect(openConversationFromMessage({ type: 'ott:open-conversation', conversationId: 'c_1-x' })).toBe(
      'c_1-x',
    );
    expect(openConversationFromMessage({ type: 'other', conversationId: 'c1' })).toBeNull();
    expect(openConversationFromMessage({ type: 'ott:open-conversation', conversationId: '../x' })).toBeNull();
    expect(openConversationFromMessage(null)).toBeNull();
    expect(openConversationFromMessage('x')).toBeNull();
  });
});
