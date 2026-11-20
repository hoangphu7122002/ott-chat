import { describe, expect, it } from 'vitest';
import { APP_TITLE, composeTabTitle } from '@web/modules/chat/model/tab-title';

describe('composeTabTitle (D-190)', () => {
  it('is the plain app title with nothing open and nothing unread', () => {
    expect(composeTabTitle({ conversationTitle: null, unread: 0 })).toBe(APP_TITLE);
  });

  it('keeps the per-conversation title (EVAL D12) when nothing is unread', () => {
    expect(composeTabTitle({ conversationTitle: 'Bình', unread: 0 })).toBe('Bình · ott-chat');
  });

  it('prefixes the unread total', () => {
    expect(composeTabTitle({ conversationTitle: null, unread: 3 })).toBe('(3) ott-chat');
  });

  it('composes the count with the conversation title', () => {
    expect(composeTabTitle({ conversationTitle: 'Bình', unread: 3 })).toBe('(3) Bình · ott-chat');
  });

  it('caps at 99+', () => {
    expect(composeTabTitle({ conversationTitle: null, unread: 99 })).toBe('(99) ott-chat');
    expect(composeTabTitle({ conversationTitle: null, unread: 100 })).toBe('(99+) ott-chat');
  });

  it('restores the title when the count returns to 0, and ignores negatives and NaN', () => {
    expect(composeTabTitle({ conversationTitle: null, unread: -2 })).toBe(APP_TITLE);
    expect(composeTabTitle({ conversationTitle: null, unread: Number.NaN })).toBe(APP_TITLE);
  });

  it('treats an empty conversation title as none', () => {
    expect(composeTabTitle({ conversationTitle: '', unread: 1 })).toBe('(1) ott-chat');
  });
});
