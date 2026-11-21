// @vitest-environment happy-dom
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import type { Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type * as AuthModule from '@web/modules/auth';
import type { SetPasswordOutcome } from '@web/modules/auth';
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
const removeCoverMutate = vi.fn();
const privacyMutate = vi.fn();
const changePassword = vi.fn<(current: string, next: string) => Promise<null>>();
const setPassword = vi.fn<(next: string, code?: string) => Promise<SetPasswordOutcome>>();
const requestPasswordCode = vi.fn<() => Promise<null>>();
let hookCall = 0;
let accountHasPassword = true;
let profileCover: string | null = 'https://cdn.test/c.webp';

vi.mock('@web/modules/profile/hooks/useProfile', () => {
  const idle = { isPending: false, isError: false, isSuccess: false, reset: () => undefined };
  return {
    useProfileQuery: () => ({
      isPending: false,
      isError: false,
      data: {
        id: 'u1',
        email: 'an@example.com',
        displayName: 'An',
        avatarUrl: 'https://cdn.test/a.webp',
        coverUrl: profileCover,
      },
    }),
    // The page calls it three times per render, always in this order: the name save,
    // the photo removal, the cover removal (D-167).
    useUpdateProfileMutation: () => {
      const which = hookCall++ % 3;
      return { ...idle, mutate: which === 0 ? updateMutate : which === 1 ? removeMutate : removeCoverMutate };
    },
    useProfilePrivacyMutation: () => ({ ...idle, mutate: privacyMutate }),
    useProfileAvatarUpload: () => ({
      target: { requestUploadUrl: vi.fn(), setAvatar: vi.fn() },
      refresh: () => undefined,
    }),
    useProfileCoverUpload: () => ({
      target: { requestUploadUrl: vi.fn(), setCover: vi.fn() },
      refresh: () => undefined,
    }),
  };
});

// The "Notification types" section (FR-8.7) is its own component with its own tests; here it just renders.
vi.mock('@web/modules/push/hooks/useNotificationPreferences', () => ({
  useNotificationPreferencesQuery: () => ({ data: undefined, isError: false }),
  useUpdateNotificationPreferences: () => ({ mutate: vi.fn(), isError: false }),
}));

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
    setPassword,
    requestPasswordCode,
  }),
}));

const { ProfilePage } = await import('./ProfilePage');

let container: HTMLElement;
let root: Root;

beforeEach(() => {
  updateMutate.mockReset();
  removeMutate.mockReset();
  removeCoverMutate.mockReset();
  privacyMutate.mockReset();
  changePassword.mockReset();
  setPassword.mockReset();
  requestPasswordCode.mockReset();
  hookCall = 0;
  accountHasPassword = true;
  profileCover = 'https://cdn.test/c.webp';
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
const queryInputByLabel = (label: string) => {
  const element = [...container.querySelectorAll('label')].find(
    (candidate) => candidate.textContent === label,
  );
  const field = element === undefined ? null : document.getElementById(element.htmlFor);
  return field instanceof HTMLInputElement ? field : null;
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
    expect(headings).toEqual([
      'Hồ sơ',
      'Giao diện và ngôn ngữ',
      'Loại thông báo',
      'Quyền riêng tư',
      'Bảo mật',
      'Xóa tài khoản',
    ]);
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

  it('has no section nav, the three sections in one column, and one avatar', () => {
    expect(container.querySelector('nav[aria-label="Các mục cài đặt"]')).toBeNull();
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

  describe('an account with no password (Google or emailed code), BUG-017', () => {
    const open = () => {
      accountHasPassword = false;
      act(() => root.unmount());
      root = createRoot(container);
      act(() => {
        root.render(
          createElement(I18nProvider, { initialLocale: 'vi', children: createElement(ProfilePage) }),
        );
      });
    };
    const flushAll = () =>
      act(async () => {
        await Promise.resolve();
        await Promise.resolve();
      });

    it('offers Set a password: status Not set, no current-password field, two fields with their own Show/Hide', () => {
      open();
      expect(container.textContent).toContain('Đặt mật khẩu');
      expect(container.textContent).toContain('Chưa đặt');
      expect(container.textContent).toContain('Google và mã email vẫn dùng được');
      expect(container.querySelectorAll('input[autocomplete="current-password"]')).toHaveLength(0);
      expect(container.textContent).not.toContain('Mật khẩu hiện tại');
      expect(
        [...container.querySelectorAll('button')].filter((b) => b.textContent === 'Hiện mật khẩu'),
      ).toHaveLength(2);
    });

    it('sends nothing for a mismatch, and says so under the confirmation', () => {
      open();
      type(input('Mật khẩu mới'), 'matkhaumoi1');
      const confirm = input('Xác nhận mật khẩu mới');
      type(confirm, 'matkhaumoi2');
      submitFormOf(confirm);
      expect(setPassword).not.toHaveBeenCalled();
      expect(document.getElementById(confirm.getAttribute('aria-describedby') ?? '')?.textContent).toBe(
        'Mật khẩu xác nhận không khớp.',
      );
    });

    it('sets the password and turns into the change form with a status message', async () => {
      open();
      setPassword.mockResolvedValue({ kind: 'done' });
      type(input('Mật khẩu mới'), 'matkhaumoi1');
      const confirm = input('Xác nhận mật khẩu mới');
      type(confirm, 'matkhaumoi1');
      submitFormOf(confirm);
      await flushAll();
      expect(setPassword).toHaveBeenCalledWith('matkhaumoi1');
      expect(container.querySelector('#settings-security [role="status"]')?.textContent).toBe(
        'Đã đặt mật khẩu. Bạn vẫn có thể đăng nhập bằng Google hoặc mã gửi qua email.',
      );
    });

    it('when Supabase wants it, emails a code, asks for it, and retries with it as the nonce', async () => {
      open();
      setPassword.mockResolvedValueOnce({ kind: 'needsCode' });
      requestPasswordCode.mockResolvedValue(null);
      type(input('Mật khẩu mới'), 'matkhaumoi1');
      const confirm = input('Xác nhận mật khẩu mới');
      type(confirm, 'matkhaumoi1');
      submitFormOf(confirm);
      await flushAll();
      expect(requestPasswordCode).toHaveBeenCalledTimes(1);
      expect(container.textContent).toContain('a***@example.com');

      setPassword.mockResolvedValueOnce({ kind: 'done' });
      type(input('Mã 6 chữ số'), '123456');
      await flushAll();
      expect(setPassword).toHaveBeenLastCalledWith('matkhaumoi1', '123456');
    });

    it('a wrong code is one alert and the code step stays open', async () => {
      open();
      setPassword.mockResolvedValueOnce({ kind: 'needsCode' });
      requestPasswordCode.mockResolvedValue(null);
      type(input('Mật khẩu mới'), 'matkhaumoi1');
      const confirm = input('Xác nhận mật khẩu mới');
      type(confirm, 'matkhaumoi1');
      submitFormOf(confirm);
      await flushAll();
      setPassword.mockResolvedValueOnce({ kind: 'failed', failure: { key: 'profile.error.codeInvalid' } });
      type(input('Mã 6 chữ số'), '000000');
      await flushAll();
      expect(container.querySelectorAll('[role="alert"]')).toHaveLength(1);
      expect(container.querySelector('[role="alert"]')?.textContent).toContain('Mã sai hoặc đã hết hạn');
      expect(queryInputByLabel('Mã 6 chữ số')).not.toBeNull();
    });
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

  describe('the cover photo (D-167)', () => {
    const dialog = () => document.querySelector('dialog[role="alertdialog"]');
    const remount = () => {
      act(() => root.unmount());
      hookCall = 0;
      root = createRoot(container);
      act(() => {
        root.render(
          createElement(I18nProvider, { initialLocale: 'vi', children: createElement(ProfilePage) }),
        );
      });
    };

    it('draws the cover in the banner, 3:1, over the flat colour', () => {
      const banner = container.querySelector('[data-testid="cover-banner"]');
      expect(banner?.className).toContain('aspect-[3/1]');
      expect(banner?.querySelector('img')?.getAttribute('src')).toBe('https://cdn.test/c.webp');
    });

    it('falls back to today’s flat band when there is no cover', () => {
      profileCover = null;
      remount();
      const banner = container.querySelector('[data-testid="cover-banner"]');
      expect(banner?.className).toContain('h-24');
      expect(banner?.className).not.toContain('aspect-');
      expect(banner?.querySelector('img')).toBeNull();
    });

    it('offers "Đổi ảnh bìa" and "Gỡ ảnh bìa" with a cover, "Thêm ảnh bìa" and no remove without one', () => {
      expect(button('Đổi ảnh bìa')).toBeDefined();
      expect(button('Gỡ ảnh bìa')).toBeDefined();
      profileCover = null;
      remount();
      expect(button('Thêm ảnh bìa')).toBeDefined();
      expect([...container.querySelectorAll('button')].some((b) => b.textContent === 'Gỡ ảnh bìa')).toBe(
        false,
      );
    });

    it('states the cover’s shape and limits before anyone picks one', () => {
      expect(container.textContent).toContain('Ảnh ngang (tỉ lệ 3:1) đẹp nhất');
      expect(container.querySelector('input[aria-label="Chọn ảnh bìa"]')).not.toBeNull();
    });

    it('removing asks first, names what is lost, and confirming sends exactly the clear request', () => {
      expect(dialog()).toBeNull();
      act(() => button('Gỡ ảnh bìa').click());
      expect(dialog()?.textContent).toContain('Gỡ ảnh bìa?');
      expect(removeCoverMutate).not.toHaveBeenCalled();

      const confirm = [...(dialog()?.querySelectorAll('button') ?? [])].find(
        (b) => b.textContent === 'Gỡ ảnh bìa',
      );
      act(() => confirm?.click());
      expect(removeCoverMutate).toHaveBeenCalledTimes(1);
      expect(removeCoverMutate.mock.calls[0]?.[0]).toEqual({ coverUrl: null });
      expect(removeMutate).not.toHaveBeenCalled();
    });

    it('a name Save still sends the name only, never the cover', () => {
      const name = input('Tên hiển thị');
      type(name, 'An Nguyen');
      submitFormOf(name);
      expect(updateMutate).toHaveBeenCalledWith({ displayName: 'An Nguyen' });
      expect(removeCoverMutate).not.toHaveBeenCalled();
    });
  });
});
