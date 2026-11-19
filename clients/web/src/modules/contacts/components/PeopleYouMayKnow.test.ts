// @vitest-environment happy-dom
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import type { Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { I18nProvider } from '@web/shared/i18n';

/**
 * FR-1.15: "Người bạn có thể biết". The section is quiet when there is nothing
 * to say, shows "N bạn chung", keeps a row on screen saying "Đã gửi lời mời"
 * after Add, and folds the long tail behind "Xem thêm".
 */
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const service = { listSuggestions: vi.fn(), sendFriendRequest: vi.fn() };
vi.mock('@web/modules/people/services', () => ({ peopleService: service }));
vi.mock('@web/modules/contacts/services', () => ({ contactsService: {} }));
vi.mock('@web/modules/chat/hooks/useChatService', () => ({ useChatService: () => ({}) }));
vi.mock('@tanstack/react-router', async () => {
  const { createElement: h } = await import('react');
  return {
    Link: ({ children, params, ...rest }: Record<string, unknown>) =>
      h('a', { ...rest, href: `/u/${(params as { userId: string }).userId}` }, children as never),
  };
});

const { PeopleYouMayKnow, SUGGESTIONS_PREVIEW } = await import('./PeopleYouMayKnow');

let container: HTMLElement;
let root: Root;
let client: QueryClient;

const person = (n: number, mutualCount = 1) => ({
  id: `u${n}`,
  displayName: `Người ${n}`,
  avatarUrl: null,
  mutualCount,
});

const render = async (people: readonly ReturnType<typeof person>[] | 'error') => {
  if (people === 'error') {
    service.listSuggestions.mockResolvedValue({ ok: false, error: { code: 'INTERNAL', message: 'down' } });
  } else {
    service.listSuggestions.mockResolvedValue({ ok: true, value: people });
  }
  await act(async () =>
    root.render(
      createElement(QueryClientProvider, {
        client,
        children: createElement(I18nProvider, {
          initialLocale: 'vi',
          children: createElement(PeopleYouMayKnow),
        }),
      }),
    ),
  );
  // The query settles on the next tick; a second act flushes it into the DOM.
  await act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
};

beforeEach(() => {
  service.listSuggestions.mockReset();
  service.sendFriendRequest.mockReset();
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
});

const buttons = () => [...container.querySelectorAll('button')];
const byText = (text: string) => buttons().find((button) => button.textContent === text)!;
const click = (element: HTMLElement) => act(async () => element.click());

describe('people you may know', () => {
  it('shows each person with their mutual friends, most first as the server sent them', async () => {
    await render([person(1, 3), person(2, 1)]);

    expect(container.querySelector('h2')?.textContent).toBe('Người bạn có thể biết');
    const rows = [...container.querySelectorAll('li')].map((row) => row.textContent);
    expect(rows[0]).toContain('Người 1');
    expect(rows[0]).toContain('3 bạn chung');
    expect(rows[1]).toContain('1 bạn chung');
  });

  it('is absent with nothing to suggest, and when the server fails', async () => {
    await render([]);
    expect(container.querySelector('section')).toBeNull();

    await act(async () => root.unmount());
    root = createRoot(container);
    client.clear();
    await render('error');
    expect(container.querySelector('section')).toBeNull();
  });

  it('Add sends the request, then the row stays and says it was sent', async () => {
    service.sendFriendRequest.mockResolvedValue({ ok: true, value: { status: 'pending' } });
    await render([person(1)]);

    await click(byText('Kết bạn'));

    expect(service.sendFriendRequest).toHaveBeenCalledWith('u1');
    expect(container.querySelector('li')?.textContent).toContain('Người 1');
    expect(container.querySelector('[role="status"]')?.textContent).toBe('Đã gửi lời mời');
    expect(buttons().some((button) => button.textContent === 'Kết bạn')).toBe(false);
    // The server stops suggesting them once asked; the screen must not re-read and lose the row.
    expect(service.listSuggestions).toHaveBeenCalledTimes(1);
  });

  it('a failed Add is said, and the button is still there to try again', async () => {
    service.sendFriendRequest.mockResolvedValue({
      ok: false,
      error: { code: 'FORBIDDEN', status: 403, message: 'no', detail: { reason: 'BLOCKED' } },
    });
    await render([person(1)]);

    await click(byText('Kết bạn'));

    expect(container.querySelector('[role="alert"]')?.textContent).toContain('Hiện không thể nhắn tin');
    expect(byText('Kết bạn')).toBeDefined();
  });

  it('folds everything past the preview behind Xem thêm, and Thu gọn folds it again', async () => {
    const total = SUGGESTIONS_PREVIEW + 3;
    await render(Array.from({ length: total }, (_, index) => person(index + 1)));

    expect(container.querySelectorAll('li')).toHaveLength(SUGGESTIONS_PREVIEW);
    await click(byText('Xem thêm (3)'));
    expect(container.querySelectorAll('li')).toHaveLength(total);
    await click(byText('Thu gọn'));
    expect(container.querySelectorAll('li')).toHaveLength(SUGGESTIONS_PREVIEW);
  });
});
