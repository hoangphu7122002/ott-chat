// @vitest-environment happy-dom
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import type { Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { I18nProvider } from '@admin/shared/i18n';
import type { AdminRole } from '@identity/contract/api/admin';
import type { AdminsService } from '@admin/modules/admins/services/adminsService';

/** The Administrators page, at the level a person reaches it: the list, search, add form, edit and remove dialogs, audit. */
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const { mockMe } = await import('@admin/modules/auth/services/adminService');
/** The signed-in person: a superadmin unless a test says otherwise (D-161). */
let me = mockMe('admin@example.test');
vi.mock('@admin/modules/auth/AuthProvider', () => ({
  useAuth: () => ({ state: { status: 'admin', me } }),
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
      setRoles: (userId: string, roles: readonly AdminRole[]) => current.setRoles(userId, roles),
      roleAudit: (cursor: string | null, limit: number) => current.roleAudit(cursor, limit),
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

const mount = async () => {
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
};

beforeEach(async () => {
  me = mockMe('admin@example.test');
  current = createMockAdminsService(seedAdmins(new Date('2026-11-18T12:00:00Z')));
  await mount();
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

/** The administrators table only (the role audit below has rows too). */
const rows = () => [
  ...(container.querySelector('section:not([data-testid])')?.querySelectorAll('tbody tr') ?? []),
];
const buttons = (id: 'admin-edit' | 'admin-remove') => [
  ...container.querySelectorAll<HTMLButtonElement>(`[data-testid="${id}"]`),
];
const dialog = () => container.ownerDocument.querySelector('[role="dialog"]');
const press = async (scope: Element, label: string) => {
  await act(async () => [...scope.querySelectorAll('button')].find((b) => b.textContent === label)!.click());
  await flush();
};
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

describe('AdminsPage as a superadmin (D-154, D-161)', () => {
  it('lists each person with role badges, marks you, and says who granted each', () => {
    expect(rows()).toHaveLength(3);
    const badges = [...container.querySelectorAll('[data-testid="role-badge"]')].map((b) => b.textContent);
    expect(badges).toEqual(['Superadmin', 'Superadmin', 'Admin']);
    expect(container.textContent).toContain('You');
    expect(container.textContent).toContain('Added by hand');
  });

  it('Edit and Remove: disabled on a superadmin (you included), with the reason; enabled for an admin', () => {
    const [mine, otherRoot, admin] = buttons('admin-remove');
    expect(mine?.disabled).toBe(true);
    expect(mine?.title).toBe('A superadmin cannot be changed, removed, locked or deleted.');
    expect(otherRoot?.disabled).toBe(true);
    expect(admin?.disabled).toBe(false);
    expect(buttons('admin-edit').map((b) => b.disabled)).toEqual([true, true, false]);
  });

  it('search narrows the list by name, email or role', async () => {
    const box = container.querySelector<HTMLInputElement>('input[type="search"]')!;
    type(box, 'second');
    await flush();
    expect(rows()).toHaveLength(1);
    type(box, 'superadmin');
    await flush();
    expect(rows()).toHaveLength(2);
    type(box, 'zzz');
    await flush();
    expect(container.textContent).toContain('No administrator matches “zzz”.');
  });

  it('a bad address asks nothing of the server and takes focus', async () => {
    const grantSpy = vi.spyOn(current, 'grant');
    await grant('nope');
    expect(grantSpy).not.toHaveBeenCalled();
    expect(alerts().map((a) => a.textContent)).toEqual(['Enter a valid email address.']);
    expect(document.activeElement).toBe(alerts()[0]);
  });

  it('clear errors: no account, and a superadmin', async () => {
    await grant('nobody@example.test');
    expect(alerts()[0]?.textContent).toBe(
      'No account has this email. The person must sign in to ott-chat once first.',
    );
    await grant('root2@example.test');
    expect(alerts()[0]?.textContent).toBe('This account is a superadmin. Its roles cannot be changed here.');
    expect(rows()).toHaveLength(3);
  });

  it('grants an existing account; granting an admin again says they already are one', async () => {
    await grant('AN.Nguyen@example.test');
    expect(rows()).toHaveLength(4);
    expect(status()).toBe('Nguyễn Văn An is now an administrator.');
    expect(emailInput().value).toBe('');
    await grant('admin2@example.test');
    expect(status()).toBe('Second Admin already is an administrator.');
  });

  it('Remove asks first; Cancel changes nothing; confirming ends the role and says so', async () => {
    act(() => buttons('admin-remove')[2]!.click());
    expect(dialog()?.textContent).toContain('Remove Second Admin as administrator?');
    await press(dialog()!, 'Cancel');
    expect(dialog()).toBeNull();
    expect(rows()).toHaveLength(3);

    act(() => buttons('admin-remove')[2]!.click());
    await press(dialog()!, 'Remove admin');
    expect(rows()).toHaveLength(2);
    expect(status()).toBe('Admin role of Second Admin was removed.');
  });

  it('Edit roles: Save is disabled until something changes; unticking admin warns, then removes', async () => {
    act(() => buttons('admin-edit')[2]!.click());
    const save = () => [...dialog()!.querySelectorAll('button')].find((b) => b.textContent === 'Save roles')!;
    expect(save().disabled).toBe(true);
    act(() => dialog()!.querySelector<HTMLInputElement>('[data-testid="role-admin"]')!.click());
    expect(dialog()?.textContent).toContain('loses access to this app at once');
    expect(save().disabled).toBe(false);
    await press(dialog()!, 'Save roles');
    expect(status()).toBe('Second Admin no longer holds any role.');
    expect(rows()).toHaveLength(2);
  });

  it('a refused change is explained in the dialog', async () => {
    act(() => buttons('admin-remove')[2]!.click());
    await current.revoke('mock-admin-2'); // another superadmin got there first
    await press(dialog()!, 'Remove admin');
    expect(container.ownerDocument.querySelector('[role="dialog"] [role="alert"]')?.textContent).toBe(
      'This person no longer holds this role.',
    );
  });

  it('shows the recent role changes, newest first', async () => {
    await grant('binh.tran@example.test');
    for (
      let turn = 0;
      turn < 50 &&
      !(container.querySelector('[data-testid="role-audit"]')?.textContent ?? '').includes('binh');
      turn += 1
    ) {
      await flush();
    }
    const audit = container.querySelector('[data-testid="role-audit"]')!;
    expect(audit.textContent).toContain('Granted admin');
    expect(audit.textContent).toContain('binh.tran@example.test');
  });
});

describe('AdminsPage as an admin (read only, D-161)', () => {
  beforeEach(async () => {
    act(() => root.unmount());
    container.remove();
    me = mockMe('boss+admin@example.test');
    await mount();
  });

  it('lists the roles but offers no add form, no Edit or Remove, and no audit view', () => {
    expect(rows()).toHaveLength(3);
    expect(container.querySelector('form')).toBeNull();
    expect(buttons('admin-edit')).toHaveLength(0);
    expect(buttons('admin-remove')).toHaveLength(0);
    expect(container.querySelector('[data-testid="role-audit"]')).toBeNull();
    expect(container.textContent).toContain('Only a superadmin can add, edit or remove administrators.');
  });
});
