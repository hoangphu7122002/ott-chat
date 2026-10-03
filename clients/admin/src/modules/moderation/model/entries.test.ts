import { describe, expect, it } from 'vitest';
import type { ModerationEntryDto } from '@chat/contract/api/admin';
import { CLAMP_CHARS, conversationLabel, flattenModerationPages, isLongText } from './entries';

const entry = (messageId: string, conversationName: string | null = null): ModerationEntryDto => ({
  messageId,
  conversationId: 'c',
  conversationName,
  senderId: 's',
  senderName: 'S',
  body: 'x',
  reason: 'Spam',
  sentAt: '2026-10-01T00:00:00Z',
  retractedAt: '2026-10-02T00:00:00Z',
});

describe('flattenModerationPages', () => {
  it('keeps order and drops a repeated message', () => {
    const rows = flattenModerationPages([
      { items: [entry('a'), entry('b')], nextCursor: 'n' },
      { items: [entry('b'), entry('c')], nextCursor: null },
    ]);
    expect(rows.map((r) => r.messageId)).toEqual(['a', 'b', 'c']);
  });
});

describe('isLongText', () => {
  it('clamps past the character limit or more than three lines', () => {
    expect(isLongText(null)).toBe(false);
    expect(isLongText('short')).toBe(false);
    expect(isLongText('x'.repeat(CLAMP_CHARS))).toBe(false);
    expect(isLongText('x'.repeat(CLAMP_CHARS + 1))).toBe(true);
    expect(isLongText('a\nb\nc')).toBe(false);
    expect(isLongText('a\nb\nc\nd')).toBe(true);
  });
});

describe('conversationLabel', () => {
  it('is the name, or null for a direct conversation', () => {
    expect(conversationLabel(entry('a', 'Study group'))).toBe('Study group');
    expect(conversationLabel(entry('a', null))).toBeNull();
    expect(conversationLabel(entry('a', '  '))).toBeNull();
  });
});
