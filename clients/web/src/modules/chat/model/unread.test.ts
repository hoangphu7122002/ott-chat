import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { ConversationDto } from '@chat/contract/api/conversation';
import { totalUnread, unreadBadge } from '@web/modules/chat/model/unread';
import { NavBadge } from '@web/shared/layouts/ShellLayout';

const conv = (unreadCount: number, mutedAt?: string) =>
  ({
    id: `c${unreadCount}${mutedAt ?? ''}`,
    unreadCount,
    ...(mutedAt ? { mutedAt } : {}),
  }) as unknown as ConversationDto;

describe('totalUnread', () => {
  it('is 0 for no conversations', () => {
    expect(totalUnread([])).toBe(0);
  });
  it('sums unread across conversations', () => {
    expect(totalUnread([conv(2), conv(0), conv(5)])).toBe(7);
  });
  it('leaves archived conversations out (FR-2.11)', () => {
    const archived = { ...conv(4), id: 'archived', archivedAt: '2026-01-01T00:00:00Z' } as ConversationDto;
    expect(totalUnread([conv(2), archived])).toBe(2);
  });
  it('leaves muted conversations out', () => {
    expect(totalUnread([conv(2), conv(9, '2026-01-01T00:00:00Z')])).toBe(2);
  });
  it('drops to 0 once everything is read', () => {
    expect(totalUnread([conv(0), conv(0)])).toBe(0);
  });
});

describe('unreadBadge', () => {
  it('is null for none or bad input', () => {
    expect(unreadBadge(0)).toBeNull();
    expect(unreadBadge(-1)).toBeNull();
    expect(unreadBadge(Number.NaN)).toBeNull();
  });
  it('shows the count, capped at 99+', () => {
    expect(unreadBadge(1)).toBe('1');
    expect(unreadBadge(99)).toBe('99');
    expect(unreadBadge(100)).toBe('99+');
  });
});

describe('NavBadge', () => {
  it('renders the count, and nothing for null', () => {
    expect(renderToStaticMarkup(createElement(NavBadge, { value: '7', ringClass: 'x' }))).toContain('>7<');
    expect(renderToStaticMarkup(createElement(NavBadge, { value: null, ringClass: 'x' }))).toBe('');
  });
});
