// @vitest-environment happy-dom
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import type { Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { I18nProvider } from '@web/shared/i18n';

/**
 * FR-1.14: the `…` on a friend's row. What a pure function cannot say: Unfriend
 * and Block ask first, naming the person, and nothing is sent until the dialog's
 * confirm; Message goes to the list's own handler.
 */
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const service = { unfriend: vi.fn(), block: vi.fn() };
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

const { FriendRowMenu } = await import('./FriendRowMenu');

let container: HTMLElement;
let root: Root;
let client: QueryClient;
const onMessage = vi.fn();

beforeEach(async () => {
  service.unfriend.mockReset().mockResolvedValue({ ok: true, value: undefined });
  service.block.mockReset().mockResolvedValue({ ok: true, value: undefined });
  onMessage.mockReset();
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  await act(async () =>
    root.render(
      createElement(QueryClientProvider, {
        client,
        children: createElement(I18nProvider, {
          initialLocale: 'vi',
          children: createElement(FriendRowMenu, {
            userId: 'u2',
            name: 'Bình',
            onMessage,
            messageBusy: false,
          }),
        }),
      }),
    ),
  );
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
});

const trigger = () => container.querySelector<HTMLButtonElement>('button[aria-haspopup="menu"]')!;
const items = () => [...container.querySelectorAll<HTMLElement>('[role="menuitem"]')];
const item = (label: string) => items().find((element) => element.textContent === label)!;
const click = (element: HTMLElement) => act(async () => element.click());
const dialog = () => container.querySelector('dialog');

describe('the friend row menu', () => {
  it('is closed until opened, then offers View profile, Message, Unfriend and Block', async () => {
    expect(items()).toHaveLength(0);
    expect(trigger().getAttribute('aria-label')).toBe('Thêm thao tác cho Bình');

    await click(trigger());

    expect(items().map((element) => element.textContent)).toEqual([
      'Xem trang cá nhân',
      'Nhắn tin',
      'Hủy kết bạn',
      'Chặn',
    ]);
    expect(item('Xem trang cá nhân').getAttribute('href')).toBe('/u/u2');
  });

  it('Message hands the friend to the list and closes the menu', async () => {
    await click(trigger());
    await click(item('Nhắn tin'));

    expect(onMessage).toHaveBeenCalledWith('u2');
    expect(items()).toHaveLength(0);
  });

  it.each([
    ['Hủy kết bạn', 'unfriend', 'Hủy kết bạn với Bình?'],
    ['Chặn', 'block', 'Chặn Bình?'],
  ] as const)(
    '%s asks first, names the person, and only the confirm sends it',
    async (label, method, title) => {
      await click(trigger());
      await click(item(label));

      expect(dialog()?.textContent).toContain(title);
      expect(service[method]).not.toHaveBeenCalled();

      const confirm = [...container.querySelectorAll('dialog button')].find(
        (button) => button.textContent === `${label === 'Chặn' ? 'Chặn' : 'Hủy kết bạn với'} Bình`,
      ) as HTMLElement;
      await click(confirm);

      expect(service[method]).toHaveBeenCalledWith('u2');
    },
  );

  it('cancelling the dialog sends nothing', async () => {
    await click(trigger());
    await click(item('Hủy kết bạn'));
    const cancel = [...container.querySelectorAll('dialog button')].find(
      (button) => button.textContent === 'Hủy',
    ) as HTMLElement;
    await click(cancel);

    expect(service.unfriend).not.toHaveBeenCalled();
    expect(dialog()).toBeNull();
  });

  it('a refusal is read inside the dialog, which stays open', async () => {
    service.block.mockResolvedValue({
      ok: false,
      error: { code: 'FORBIDDEN', status: 403, message: 'no', detail: { reason: 'BLOCKED' } },
    });
    await click(trigger());
    await click(item('Chặn'));
    const confirm = [...container.querySelectorAll('dialog button')].find(
      (button) => button.textContent === 'Chặn Bình',
    ) as HTMLElement;
    await click(confirm);

    expect(dialog()).not.toBeNull();
    expect(container.querySelector('dialog [role="alert"]')?.textContent).toContain(
      'Hiện không thể nhắn tin',
    );
  });
});
