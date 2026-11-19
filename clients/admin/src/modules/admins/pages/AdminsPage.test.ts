// @vitest-environment happy-dom
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import type { Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { I18nProvider } from '@admin/shared/i18n';
import type { AdminsService } from '@admin/modules/admins/services/adminsService';

/** The Administrators page, at the level a person reaches it: the list, the add form, the revoke dialog. */
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock('@admin/modules/auth/AuthProvider', () => ({
  useAuth: () => ({
    state: {
      status: 'admin',
      me: { userId: 'mock-admin-1', email: 'admin@example.test', displayName: 'Mock Admin' },
    },
  }),
}));

// A fresh in-memory service per test, behind the one binding the page imports.
let current: AdminsService;
vi.mock('@admin/modules/admins/services/adminsService', async (importOriginal) => {
  const original = await importOriginal<Record<string, unknown>>();
  return {
    ...original,
    adminsService: {
      list: () => current.list(),
      grant: (email: string) => current.grant(email),
      revoke: (userId: string) => current.revoke(userId),
    },
  };
});

const { AdminsPage } = await import('./AdminsPage');
const { createMockAdminsService, seedAdmins } = await import('@admin/modules/admins/services/adminsService');

let container: HTMLElement;
let root: Root;

/** Lets the query and its refetch settle; a few timers, because a loaded machine needs more than one. */
const flush = () =>
  act(async () => {
    for (let turn = 0; turn < 5; turn += 1) await new Promise((resolve) => setTimeout(resolve, 5));
  });

/** Waits for the first list to be drawn, however slow the machine is (skeleton rows are rows too: wait for a name). */
const untilListed = async () => {
  for (let turn = 0; turn < 100 && !(container.textContent ?? '').includes('Second Admin'); turn += 1) {
    await flush();
  }
};

beforeEach(async () => {
  current = createMockAdminsService(seedAdmins(new Date('2026-11-18T12:00:00Z')));
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  act(() => {
    root.render(
      createElement(QueryClientProvider, {
        client,
        children: createElement(I18nProvider, { initialLocale: 'en', children: createElement(AdminsPage) }),
      }),
    );
  });
  await untilListed();
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

const rows = () => [...container.querySelectorAll('tbody tr')];
const revokeButtons = () => [
  ...container.querySelectorAll<HTMLButtonElement>('[data-testid="admin-revoke"]'),
];
const emailInput = () => container.querySelector<HTMLInputElement>('input[type="email"]')!;
const type = (field: HTMLInputElement, value: string) =>
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(field, value);
    field.dispatchEvent(new Event('input', { bubbles: true }));
  });
const grant = async (email: string) => {
  type(emailInput(), email);
  await act(async () => {
    container.querySelector('form')?.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
  });
  await flush();
};
const alerts = () => [...container.querySelectorAll('[role="alert"]')];
const status = () => container.querySelector('[role="status"]')?.textContent;

describe('AdminsPage (D-154)', () => {
  it('lists the admins, marks you, and says who granted each', () => {
    expect(rows()).toHaveLength(2);
    expect(container.textContent).toContain('Mock Admin');
    expect(container.textContent).toContain('You');
    expect(container.textContent).toContain('Added by hand');
    expect(container.textContent).toContain('admin@example.test');
  });

  it('Revoke is disabled for yourself, with the reason, and enabled for another admin', () => {
    const [mine, other] = revokeButtons();
    expect(mine?.disabled).toBe(true);
    expect(mine?.title).toBe('You cannot revoke your own access. Ask another admin.');
    expect(other?.disabled).toBe(false);
  });

  it('a bad address asks nothing of the server and takes focus', async () => {
    const grantSpy = vi.spyOn(current, 'grant');
    await grant('nope');
    expect(grantSpy).not.toHaveBeenCalled();
    expect(alerts().map((a) => a.textContent)).toEqual(['Enter a valid email address.']);
    expect(document.activeElement).toBe(alerts()[0]);
    expect(emailInput().getAttribute('aria-invalid')).toBe('true');
  });

  it('an address with no account says so clearly and adds nobody', async () => {
    await grant('nobody@example.test');
    expect(alerts()[0]?.textContent).toBe(
      'No account has this email. The person must sign in to ott-chat once first.',
    );
    expect(rows()).toHaveLength(2);
  });

  it('grants an existing account: the list grows, the field clears and the outcome is announced', async () => {
    await grant('AN.Nguyen@example.test');
    expect(rows()).toHaveLength(3);
    expect(status()).toBe('Nguyễn Văn An is now an administrator.');
    expect(emailInput().value).toBe('');
  });

  it('granting an admin again says they already are one', async () => {
    await grant('admin2@example.test');
    expect(rows()).toHaveLength(2);
    expect(status()).toBe('Second Admin already is an administrator.');
  });

  it('revoke asks first, then removes the row and says so; Cancel changes nothing', async () => {
    const other = revokeButtons()[1]!;
    act(() => other.click());
    const dialog = container.ownerDocument.querySelector('[role="dialog"]')!;
    expect(dialog.textContent).toContain('Revoke admin access of Second Admin?');

    act(() => [...dialog.querySelectorAll('button')].find((b) => b.textContent === 'Cancel')!.click());
    expect(container.ownerDocument.querySelector('[role="dialog"]')).toBeNull();
    expect(rows()).toHaveLength(2);

    act(() => revokeButtons()[1]!.click());
    const again = container.ownerDocument.querySelector('[role="dialog"]')!;
    await act(async () =>
      [...again.querySelectorAll('button')].find((b) => b.textContent === 'Revoke access')!.click(),
    );
    await flush();
    expect(rows()).toHaveLength(1);
    expect(status()).toBe('Admin access of Second Admin was revoked.');
    // One left: it is you, so Revoke stays disabled.
    expect(revokeButtons()[0]?.disabled).toBe(true);
  });

  it('a refused revoke (someone else already revoked them) is explained in the dialog', async () => {
    act(() => revokeButtons()[1]!.click());
    await current.revoke('mock-admin-2'); // another admin got there first
    const dialog = container.ownerDocument.querySelector('[role="dialog"]')!;
    await act(async () =>
      [...dialog.querySelectorAll('button')].find((b) => b.textContent === 'Revoke access')!.click(),
    );
    await flush();
    expect(container.ownerDocument.querySelector('[role="dialog"] [role="alert"]')?.textContent).toBe(
      'This person is no longer an administrator.',
    );
  });
});
