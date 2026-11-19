// @vitest-environment happy-dom
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import type { Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type * as AuthModule from '@web/modules/auth';
import { I18nProvider } from '@web/shared/i18n';

/**
 * The profile screen at the level a person reaches it: three sections, the
 * photo rules stated before picking, and the two things that must not happen
 * silently — a photo removed without asking, and a bad form sent to the server.
 * The hooks are replaced (the data layer is not what is under test); the
 * markup, focus and wiring are the real page.
 */
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// The page now shows an Android-download link that reads /download/version.json; no network here.
vi.mock('@web/modules/download/services/apkInfoService', () => ({ fetchApkInfo: async () => null }));

const updateMutate = vi.fn();
const removeMutate = vi.fn();
const changePassword = vi.fn<(current: string, next: string) => Promise<null>>();
let hookCall = 0;
let accountHasPassword = true;

vi.mock('@web/modules/profile/hooks/useProfile', () => {
  const idle = { isPending: false, isError: false, isSuccess: false, reset: () => undefined };
  return {
    useProfileQuery: () => ({
      isPending: false,
      isError: false,
      data: { id: 'u1', email: 'an@example.com', displayName: 'An', avatarUrl: 'https://cdn.test/a.webp' },
    }),
    // The page calls it twice per render: the name save first, the photo removal second.
    useUpdateProfileMutation: () => ({ ...idle, mutate: hookCall++ % 2 === 0 ? updateMutate : removeMutate }),
    useProfileAvatarUpload: () => ({
      target: { requestUploadUrl: vi.fn(), setAvatar: vi.fn() },
      refresh: () => undefined,
    }),
  };
});

vi.mock('@web/modules/profile/hooks/useAccountDeletion', () => ({
  useDeleteMyAccountMutation: () => ({ isPending: false, isError: false, mutate: vi.fn() }),
  deletionErrorKind: () => 'generic',
}));

vi.mock('@web/modules/auth', async (importOriginal) => ({
  ...(await importOriginal<typeof AuthModule>()),
  useAuthContext: () => ({
    status: 'signedIn',
    user: { id: 'u1', email: 'an@example.com', displayName: 'An', hasPassword: accountHasPassword },
    changePassword,
  }),
}));

const { ProfilePage } = await import('./ProfilePage');

let container: HTMLElement;
let root: Root;

beforeEach(() => {
  updateMutate.mockReset();
  removeMutate.mockReset();
  changePassword.mockReset();
  hookCall = 0;
  accountHasPassword = true;
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => {
    root.render(createElement(I18nProvider, { initialLocale: 'vi', children: createElement(ProfilePage) }));
  });
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

const input = (label: string) => {
  const element = [...container.querySelectorAll('label')].find(
    (candidate) => candidate.textContent === label,
  );
  const field = element === undefined ? null : document.getElementById(element.htmlFor);
  if (!(field instanceof HTMLInputElement)) throw new Error(`no input labelled ${label}`);
  return field;
};
const button = (name: string) => {
  const found = [...container.querySelectorAll('button')].find((candidate) => candidate.textContent === name);
  if (found === undefined) throw new Error(`no button ${name}`);
  return found;
};
const type = (field: HTMLInputElement, value: string) =>
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(field, value);
    field.dispatchEvent(new Event('input', { bubbles: true }));
  });
const submitFormOf = (field: Element | null) =>
  act(() => {
    field?.closest('form')?.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
  });

describe('ProfilePage', () => {
  it('groups the page into profile, appearance and language, and security sections', () => {
    const headings = [...container.querySelectorAll('h2')].map((heading) => heading.textContent);
    expect(headings).toEqual(['Hồ sơ', 'Giao diện và ngôn ngữ', 'Bảo mật', 'Xóa tài khoản']);
    for (const section of container.querySelectorAll('section')) {
      expect(section.getAttribute('aria-labelledby')).not.toBeNull();
    }
  });

  it('delete account stays inert until the account email is typed back', () => {
    expect(container.querySelector('[data-testid="delete-account-dialog"]')).toBeNull();
    act(() => container.querySelector<HTMLElement>('[data-testid="delete-account-open"]')?.click());
    const confirm = container.querySelector('[data-testid="delete-account-confirm"]');
    expect(confirm?.getAttribute('aria-disabled')).toBe('true');
    type(container.querySelector<HTMLInputElement>('[data-testid="delete-account-email"]')!, 'wrong@x.com');
    expect(confirm?.getAttribute('aria-disabled')).toBe('true');
    type(
      container.querySelector<HTMLInputElement>('[data-testid="delete-account-email"]')!,
      ' AN@example.com ',
    );
    expect(confirm?.getAttribute('aria-disabled')).toBe('false');
  });

  it('has one section nav whose entries each point at a real section, and one avatar', () => {
    const nav = container.querySelector('nav[aria-label="Các mục cài đặt"]');
    const entries = [...(nav?.querySelectorAll('button') ?? [])].map((button) => button.textContent);
    expect(entries).toEqual(['Hồ sơ', 'Giao diện và ngôn ngữ', 'Bảo mật']);
    for (const id of ['settings-profile', 'settings-appearance', 'settings-security']) {
      expect(container.querySelector(`section#${id}`)).not.toBeNull();
    }
    expect(container.querySelectorAll('[aria-label="Ảnh đại diện của bạn"]')).toHaveLength(1);
  });

  it('states the accepted types and the size limit before anyone picks a photo', () => {
    expect(container.textContent).toContain('Chấp nhận JPEG, PNG, WebP, GIF, tối đa 20 MB');
  });

  it('a name Save with an empty name sends nothing and puts focus on the field with its error beside it', () => {
    const name = input('Tên hiển thị');
    type(name, '   ');
    submitFormOf(name);
    expect(updateMutate).not.toHaveBeenCalled();
    expect(name.getAttribute('aria-invalid')).toBe('true');
    expect(document.activeElement).toBe(name);
    expect(document.getElementById(name.getAttribute('aria-describedby') ?? '')?.textContent).toBe(
      'Tên hiển thị phải từ 1 đến 50 ký tự.',
    );
  });

  it('a valid name Save sends the name only, never the photo', () => {
    const name = input('Tên hiển thị');
    type(name, 'An Nguyen');
    submitFormOf(name);
    expect(updateMutate).toHaveBeenCalledWith({ displayName: 'An Nguyen' });
  });

  it('change password: a mismatch is reported under the confirmation field and nothing is sent', () => {
    type(input('Mật khẩu hiện tại'), 'matkhaucu1');
    type(input('Mật khẩu mới'), 'matkhaumoi1');
    const confirm = input('Xác nhận mật khẩu mới');
    type(confirm, 'matkhaumoi2');
    submitFormOf(confirm);
    expect(changePassword).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(confirm);
    expect(document.getElementById(confirm.getAttribute('aria-describedby') ?? '')?.textContent).toBe(
      'Mật khẩu xác nhận không khớp.',
    );
  });

  it('change password: three password fields, each with its own show/hide, and the right autocomplete', () => {
    expect(input('Mật khẩu hiện tại').getAttribute('autocomplete')).toBe('current-password');
    expect(input('Mật khẩu mới').getAttribute('autocomplete')).toBe('new-password');
    expect(input('Xác nhận mật khẩu mới').getAttribute('autocomplete')).toBe('new-password');
    expect(
      [...container.querySelectorAll('button')].filter((b) => b.textContent === 'Hiện mật khẩu'),
    ).toHaveLength(3);
  });

  it('BUG-017: an account with no password (Google or emailed code) gets the Forgot-password guidance, no old-password form', () => {
    accountHasPassword = false;
    act(() => root.unmount());
    root = createRoot(container);
    act(() => {
      root.render(createElement(I18nProvider, { initialLocale: 'vi', children: createElement(ProfilePage) }));
    });
    expect(container.textContent).toContain('Quên mật khẩu?');
    expect(container.querySelectorAll('input[autocomplete="current-password"]')).toHaveLength(0);
    expect(container.textContent).not.toContain('Mật khẩu hiện tại');
  });

  describe('removing the photo', () => {
    const dialog = () => document.querySelector('dialog[role="alertdialog"]');

    it('asks first, naming what is lost, and sends nothing until confirmed', () => {
      expect(dialog()).toBeNull();
      act(() => button('Gỡ ảnh').click());
      expect(dialog()?.textContent).toContain('Gỡ ảnh đại diện?');
      expect(removeMutate).not.toHaveBeenCalled();
    });

    it('confirming sends exactly the clear request', () => {
      act(() => button('Gỡ ảnh').click());
      const confirm = [...(dialog()?.querySelectorAll('button') ?? [])].find(
        (b) => b.textContent === 'Gỡ ảnh',
      );
      act(() => confirm?.click());
      expect(removeMutate).toHaveBeenCalledTimes(1);
      expect(removeMutate.mock.calls[0]?.[0]).toEqual({ avatarUrl: null });
    });

    it('cancelling sends nothing and hands focus back to the button that opened it', () => {
      const opener = button('Gỡ ảnh');
      opener.focus();
      act(() => opener.click());
      const cancel = [...(dialog()?.querySelectorAll('button') ?? [])].find((b) => b.textContent === 'Hủy');
      act(() => cancel?.click());
      expect(removeMutate).not.toHaveBeenCalled();
      expect(dialog()).toBeNull();
      expect(document.activeElement).toBe(opener);
    });
  });
});
