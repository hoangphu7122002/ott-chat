// @vitest-environment happy-dom
import { StrictMode, act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import type { Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { I18nProvider } from '@web/shared/i18n';
import type { MessageKey } from '@web/shared/i18n';
import { SignInPage } from './SignInPage';
import type { SignInPageProps } from './SignInPage';

// The page now shows an Android-download link that reads /download/version.json; no network here.
vi.mock('@web/modules/download/services/apkInfoService', () => ({ fetchApkInfo: async () => null }));

/**
 * What a person can reach on the sign-in flow that `auth-form.test.ts` and
 * `email-first.test.ts` (pure functions) cannot say: the attributes a password
 * manager and the keyboard read, the code that submits itself, the button that
 * is never disabled up-front, the summary that takes focus, and the second
 * submit that is dropped.
 *
 * Vietnamese on purpose: it is the default language, and the strings below are
 * what a person there reads.
 */
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLElement;
let root: Root;

beforeEach(() => {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.useRealTimers();
});

const sent = { key: 'auth.codeSentNotice' } as const;

const render = (props: Partial<SignInPageProps> = {}) =>
  act(() => {
    root.render(
      createElement(I18nProvider, {
        initialLocale: 'vi',
        children: createElement(SignInPage, {
          error: null,
          onSignIn: () => Promise.resolve(),
          onSignUp: () => Promise.resolve(null),
          onRequestEmailOtp: () => Promise.resolve(sent),
          onVerifyEmailOtp: () => Promise.resolve(),
          ...props,
        }),
      }),
    );
  });

const queryInput = (label: string) => {
  const element = [...container.querySelectorAll('label')].find(
    (candidate) => candidate.textContent === label,
  );
  const field = element === undefined ? null : document.getElementById(element.htmlFor);
  return field instanceof HTMLInputElement ? field : null;
};
const input = (label: string) => {
  const field = queryInput(label);
  if (field === null) throw new Error(`no input labelled ${label}`);
  return field;
};
const queryButton = (name: string) =>
  [...container.querySelectorAll('button')].find((candidate) => candidate.textContent === name);
const button = (name: string) => {
  const found = queryButton(name);
  if (found === undefined) throw new Error(`no button ${name}`);
  return found;
};
const type = (field: HTMLInputElement, value: string) =>
  act(() => {
    // React tracks the value itself; the native setter is what its onChange sees.
    const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
    set?.call(field, value);
    field.dispatchEvent(new Event('input', { bubbles: true }));
  });
const submit = () =>
  act(() => {
    container.querySelector('form')?.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
  });
const flush = () =>
  act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
const alerts = () => [...container.querySelectorAll('[role="alert"]')];
const statuses = () => [...container.querySelectorAll('[role="status"]')].map((node) => node.textContent);
const headings = () => [...container.querySelectorAll('h1')].map((heading) => heading.textContent);

const LANDING_PASSWORD = 'Đăng nhập bằng email và mật khẩu';

/** Landing → "Sign in with email and password". */
const openPassword = (props: Partial<SignInPageProps> = {}) => {
  render(props);
  act(() => button(LANDING_PASSWORD).click());
};

/** Landing → password → "Email me a one-time code": the screen that asks for an address. */
const openEmailScreen = (props: Partial<SignInPageProps> = {}) => {
  openPassword(props);
  act(() => button('Nhận mã đăng nhập qua email').click());
};

/** Opens the code screen the way a person does: an address, then Continue. */
const reachCodeScreen = async (props: Partial<SignInPageProps> = {}) => {
  openEmailScreen(props);
  type(input('Email'), 'an@example.com');
  submit();
  await flush();
};

describe('SignInPage — the landing offers exactly two ways in', () => {
  const choices = () =>
    [...container.querySelectorAll('button')]
      .filter((candidate) => candidate.closest('[role="group"]') === null)
      .map((candidate) => candidate.textContent);

  it('Google and email-and-password, in that order, and nothing else', () => {
    render({ onSignInWithOAuth: () => Promise.resolve() });
    expect(choices()).toEqual(['Tiếp tục với Google', LANDING_PASSWORD]);
    expect(container.querySelectorAll('input')).toHaveLength(0);
    expect(container.querySelector('button[type="submit"]')).toBeNull();
  });

  it('has no register button, no email field and no code link up here', () => {
    render({ onSignInWithOAuth: () => Promise.resolve() });
    expect(container.textContent).not.toContain('Tạo tài khoản mới');
    expect(container.textContent).not.toContain('Nhận mã đăng nhập qua email');
    expect(queryInput('Email')).toBeNull();
  });

  it('shows only the password choice when Google is not enabled', () => {
    render();
    expect(choices()).toEqual([LANDING_PASSWORD]);
  });

  it('has exactly one h1', () => {
    render();
    expect(headings()).toEqual(['Đăng nhập']);
  });

  it('does not take focus on arrival: on a phone the keyboard would cover Google', () => {
    render({ onSignInWithOAuth: () => Promise.resolve() });
    expect(document.activeElement).toBe(document.body);
  });

  it('does not take focus on arrival under React StrictMode either (its dev-only double effect)', () => {
    act(() => {
      root.render(
        createElement(StrictMode, {
          children: createElement(I18nProvider, {
            initialLocale: 'vi',
            children: createElement(SignInPage, {
              error: null,
              onSignIn: () => Promise.resolve(),
              onRequestEmailOtp: () => Promise.resolve(sent),
              onVerifyEmailOtp: () => Promise.resolve(),
            }),
          }),
        }),
      );
    });
    expect(document.activeElement).toBe(document.body);
  });

  it('starts Google from the landing', () => {
    const onSignInWithOAuth = vi.fn(() => Promise.resolve());
    render({ onSignInWithOAuth });
    act(() => button('Tiếp tục với Google').click());
    expect(onSignInWithOAuth).toHaveBeenCalledWith('google');
  });

  it('Back from the password screen returns to the two choices', () => {
    render({ onSignInWithOAuth: () => Promise.resolve() });
    act(() => button(LANDING_PASSWORD).click());
    expect(choices().includes('Tiếp tục với Google')).toBe(false);
    act(() => button('Quay lại').click());
    expect(choices()).toEqual(['Tiếp tục với Google', LANDING_PASSWORD]);
  });

  it('Google is not offered on the password screen: the landing is where it lives', () => {
    openPassword({ onSignInWithOAuth: () => Promise.resolve() });
    expect(queryButton('Tiếp tục với Google')).toBeUndefined();
  });
});

describe('SignInPage — the emailed code, address first', () => {
  it('is a minor link inside the password screen, with a form that asks for an address', () => {
    openEmailScreen();
    expect(headings()).toEqual(['Đăng nhập bằng mã']);
    expect(queryInput('Mật khẩu')).toBeNull();
    expect(button('Tiếp tục')).toBeDefined();
    expect(container.textContent).toContain('Khi tiếp tục, bạn đồng ý');
  });

  it('tells the browser it is an email, with the right keyboard', () => {
    openEmailScreen();
    const email = input('Email');
    expect(email.getAttribute('autocomplete')).toBe('email');
    expect(email.getAttribute('inputmode')).toBe('email');
    expect(email.getAttribute('autocapitalize')).toBe('none');
  });

  it('opens with the address field under the cursor', () => {
    openEmailScreen();
    expect(document.activeElement).toBe(input('Email'));
  });

  it('Back returns to the password screen', () => {
    openEmailScreen();
    act(() => button('Quay lại').click());
    expect(headings()).toEqual(['Đăng nhập bằng mật khẩu']);
  });

  it('an empty submit asks for nothing, lists what is wrong and moves focus to the summary', () => {
    const onRequestEmailOtp = vi.fn(() => Promise.resolve(sent));
    openEmailScreen({ onRequestEmailOtp });
    submit();

    expect(onRequestEmailOtp).not.toHaveBeenCalled();
    const [summary, ...rest] = alerts();
    expect(rest).toEqual([]);
    expect(document.activeElement).toBe(summary);
    expect(summary?.textContent).toContain('Có 1 điều cần sửa');
    const email = input('Email');
    expect(email.getAttribute('aria-invalid')).toBe('true');
    const message = document.getElementById(email.getAttribute('aria-describedby') ?? '');
    expect(message?.textContent).toBe('Hãy nhập địa chỉ email hợp lệ.');
  });

  it('sends a code to the normalised address and opens the code screen', async () => {
    const onRequestEmailOtp = vi.fn(() => Promise.resolve(sent));
    openEmailScreen({ onRequestEmailOtp });
    type(input('Email'), '  AN@Example.com ');
    submit();
    await flush();
    expect(onRequestEmailOtp).toHaveBeenCalledWith('an@example.com');
    expect(headings()).toEqual(['Kiểm tra email của bạn']);
  });

  it('stays on the address screen when the code could not be sent (rate-limited)', async () => {
    openEmailScreen({ onRequestEmailOtp: () => Promise.resolve(null), error: 'auth.error.rateLimited' });
    type(input('Email'), 'an@example.com');
    submit();
    await flush();
    expect(headings()).toEqual(['Đăng nhập bằng mã']);
    expect(alerts()[0]?.textContent).toContain('quá nhanh');
  });

  it('says the same thing whatever the address — nothing here reveals an account', async () => {
    // The page only ever sees the notice the parent resolves; for a known and an
    // unknown address that is the same generic one.
    await reachCodeScreen();
    expect(container.textContent).toContain('Nếu địa chỉ hợp lệ, mã gồm 6 chữ số đã được gửi.');
  });
});

describe('SignInPage — screen 2, the code', () => {
  it('shows one numeric one-time-code input and does not ask for the email again', async () => {
    await reachCodeScreen();
    expect(queryInput('Email')).toBeNull();
    const code = input('Mã 6 chữ số');
    expect(code.getAttribute('autocomplete')).toBe('one-time-code');
    expect(code.getAttribute('inputmode')).toBe('numeric');
    expect(code.type).toBe('text');
    // No maxlength: the browser would cut a pasted "123 456" before it is cleaned.
    expect(code.hasAttribute('maxlength')).toBe(false);
    // The six slots are decoration; the one field is what is announced.
    expect(container.querySelectorAll('input')).toHaveLength(1);
    expect(code.parentElement?.querySelector('[aria-hidden="true"]')).not.toBeNull();
  });

  it('says where the code went, masked, and has one h1', async () => {
    await reachCodeScreen();
    expect(container.textContent).toContain('a***@example.com');
    expect(container.textContent).not.toContain('an@example.com');
    expect(headings()).toHaveLength(1);
  });

  it('puts the cursor in the code field', async () => {
    await reachCodeScreen();
    expect(document.activeElement).toBe(input('Mã 6 chữ số'));
  });

  it('submits by itself at the sixth digit, and not before', async () => {
    const onVerifyEmailOtp = vi.fn(() => Promise.resolve());
    await reachCodeScreen({ onVerifyEmailOtp });
    type(input('Mã 6 chữ số'), '12345');
    expect(onVerifyEmailOtp).not.toHaveBeenCalled();
    type(input('Mã 6 chữ số'), '123456');
    expect(onVerifyEmailOtp).toHaveBeenCalledTimes(1);
    expect(onVerifyEmailOtp).toHaveBeenCalledWith('an@example.com', '123456');
  });

  it('submits a new code pasted over a wrong one that is already six digits long', async () => {
    const onVerifyEmailOtp = vi.fn(() => Promise.resolve());
    await reachCodeScreen({ onVerifyEmailOtp });
    type(input('Mã 6 chữ số'), '000000');
    await flush();
    type(input('Mã 6 chữ số'), '654321');
    await flush();
    expect(onVerifyEmailOtp).toHaveBeenLastCalledWith('an@example.com', '654321');
  });

  it('cleans a pasted code and submits it', async () => {
    const onVerifyEmailOtp = vi.fn(() => Promise.resolve());
    await reachCodeScreen({ onVerifyEmailOtp });
    type(input('Mã 6 chữ số'), '123 456');
    expect(input('Mã 6 chữ số').value).toBe('123456');
    expect(onVerifyEmailOtp).toHaveBeenCalledWith('an@example.com', '123456');
  });

  it('ignores anything that is not a digit', async () => {
    await reachCodeScreen();
    type(input('Mã 6 chữ số'), 'ab12');
    expect(input('Mã 6 chữ số').value).toBe('12');
  });

  it('does not submit twice when the button is pressed while the code is being checked', async () => {
    let finish: () => void = () => undefined;
    const onVerifyEmailOtp = vi.fn(() => new Promise<void>((resolve) => (finish = resolve)));
    await reachCodeScreen({ onVerifyEmailOtp });
    type(input('Mã 6 chữ số'), '123456');
    submit();
    expect(onVerifyEmailOtp).toHaveBeenCalledTimes(1);
    expect(button('Đang xác nhận…').getAttribute('aria-disabled')).toBe('true');
    expect(statuses()).toContain('Đang kiểm tra mã…');
    await act(async () => {
      finish();
      await Promise.resolve();
    });
  });

  it('the Verify button is the fallback: with a short code it says what is missing and keeps focus in the field', async () => {
    const onVerifyEmailOtp = vi.fn(() => Promise.resolve());
    await reachCodeScreen({ onVerifyEmailOtp });
    type(input('Mã 6 chữ số'), '123');
    submit();
    expect(onVerifyEmailOtp).not.toHaveBeenCalled();
    const field = input('Mã 6 chữ số');
    expect(field.getAttribute('aria-invalid')).toBe('true');
    expect(field.getAttribute('aria-describedby')).toContain(`${field.id}-error`);
    expect(document.getElementById(`${field.id}-error`)?.textContent).toContain('Hãy nhập mã 6 chữ số');
    expect(document.activeElement).toBe(field);
  });

  it('a wrong code is one alert, the field keeps its value, and focus stays in the field', async () => {
    const wrong: MessageKey = 'auth.error.invalidOtp';
    const onVerifyEmailOtp = vi.fn(() => Promise.resolve());
    await reachCodeScreen({ onVerifyEmailOtp });
    type(input('Mã 6 chữ số'), '000000');
    // The parent reports the failure the way `useAuth` does: a new `error` prop.
    render({ onVerifyEmailOtp, error: wrong });
    await flush();
    expect(alerts()).toHaveLength(1);
    expect(alerts()[0]?.textContent).toContain('Mã không đúng hoặc đã hết hạn');
    expect(input('Mã 6 chữ số').value).toBe('000000');
    expect(input('Mã 6 chữ số').getAttribute('aria-invalid')).toBe('true');
    expect(document.activeElement).toBe(input('Mã 6 chữ số'));
  });

  it('too many attempts reads differently from a wrong code', async () => {
    await reachCodeScreen();
    type(input('Mã 6 chữ số'), '000000');
    render({ error: 'auth.error.rateLimited' });
    await flush();
    expect(alerts()[0]?.textContent).toContain('quá nhanh');
  });

  it('editing the code hides the stale answer', async () => {
    await reachCodeScreen({ error: 'auth.error.invalidOtp' });
    type(input('Mã 6 chữ số'), '1');
    expect(alerts()).toEqual([]);
  });

  it('lets a person go back to a different email without retyping the rest', async () => {
    await reachCodeScreen();
    act(() => button('Dùng email khác').click());
    expect(headings()).toEqual(['Đăng nhập bằng mã']);
    expect(input('Email').value).toBe('an@example.com');
    expect(document.activeElement).toBe(input('Email'));
  });

  it('pasting is not blocked on the code field', async () => {
    await reachCodeScreen();
    const paste = new Event('paste', { bubbles: true, cancelable: true });
    input('Mã 6 chữ số').dispatchEvent(paste);
    expect(paste.defaultPrevented).toBe(false);
  });
});

describe('SignInPage — resending the code', () => {
  it('counts down, then lets a person ask again — and counts down again', async () => {
    vi.useFakeTimers();
    const onRequestEmailOtp = vi.fn(() => Promise.resolve(sent));
    await reachCodeScreen({ onRequestEmailOtp });
    expect(onRequestEmailOtp).toHaveBeenCalledTimes(1);

    const waiting = button('Gửi mã mới sau 1:00');
    expect(waiting.hasAttribute('disabled')).toBe(true);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(18_000);
    });
    expect(button('Gửi mã mới sau 0:42')).toBeDefined();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(42_000);
    });
    const ready = button('Gửi lại mã');
    expect(ready.hasAttribute('disabled')).toBe(false);
    // Only the end of the wait is announced, once.
    expect(statuses()).toContain('Bạn có thể gửi mã mới ngay bây giờ.');

    await act(async () => {
      ready.click();
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(onRequestEmailOtp).toHaveBeenCalledTimes(2);
    expect(onRequestEmailOtp).toHaveBeenLastCalledWith('an@example.com');
    expect(button('Gửi mã mới sau 1:00').hasAttribute('disabled')).toBe(true);
  });
});

describe('SignInPage — the password path', () => {
  it('is reached from the first screen, and names itself with one h1', () => {
    openPassword();
    expect(headings()).toEqual(['Đăng nhập bằng mật khẩu']);
  });

  it('pairs the email with a saved password', () => {
    openPassword();
    expect(input('Email').getAttribute('autocomplete')).toBe('username');
    expect(input('Mật khẩu').getAttribute('autocomplete')).toBe('current-password');
  });

  it('signing in asks for no confirm-password; creating an account is one button away', () => {
    openPassword();
    expect(queryInput('Xác nhận mật khẩu mới')).toBeNull();
    expect(button('Tạo tài khoản mới')).toBeDefined();
  });

  it('offers no way to create an account when the page was not given the means', () => {
    // Rendered without `onSignUp`, which the helper's defaults always supply.
    act(() => {
      root.render(
        createElement(I18nProvider, {
          initialLocale: 'vi',
          children: createElement(SignInPage, {
            error: null,
            onSignIn: () => Promise.resolve(),
            onRequestEmailOtp: () => Promise.resolve(sent),
            onVerifyEmailOtp: () => Promise.resolve(),
          }),
        }),
      );
    });
    act(() => button(LANDING_PASSWORD).click());
    expect(queryButton('Tạo tài khoản mới')).toBeUndefined();
  });

  it('shows and hides the password with a button that is not named by an aria-label', () => {
    openPassword();
    const password = input('Mật khẩu');
    expect(password.type).toBe('password');
    const toggle = button('Hiện mật khẩu');
    expect(toggle.hasAttribute('aria-label')).toBe(false);
    act(() => toggle.click());
    expect(password.type).toBe('text');
    expect(button('Ẩn mật khẩu')).toBeDefined();
  });

  it('offers the emailed code as a link, and a way back to the landing', () => {
    openPassword();
    act(() => button('Nhận mã đăng nhập qua email').click());
    expect(headings()).toEqual(['Đăng nhập bằng mã']);
  });

  it('does not disable the button before the first attempt', () => {
    openPassword();
    const primary = button('Đăng nhập');
    expect(primary.hasAttribute('disabled')).toBe(false);
    expect(primary.getAttribute('aria-disabled')).toBe('false');
  });

  it('an empty submit calls nothing, lists what is wrong and moves focus to the summary', () => {
    const onSignIn = vi.fn(() => Promise.resolve());
    openPassword({ onSignIn });
    submit();

    expect(onSignIn).not.toHaveBeenCalled();
    const [summary, ...rest] = alerts();
    expect(rest).toEqual([]);
    expect(document.activeElement).toBe(summary);
    expect(summary?.textContent).toContain('Có 2 điều cần sửa');
  });

  it('a summary entry moves focus to its field', () => {
    openPassword();
    submit();
    const entry = [...(alerts()[0]?.querySelectorAll('button') ?? [])].find(
      (candidate) => candidate.textContent === 'Hãy nhập mật khẩu.',
    );
    act(() => entry?.click());
    expect(document.activeElement).toBe(input('Mật khẩu'));
  });

  it('errors are live once shown: fixing the email clears its error', () => {
    openPassword();
    submit();
    type(input('Email'), 'an@example.com');
    expect(input('Email').hasAttribute('aria-invalid')).toBe(false);
    expect(input('Mật khẩu').getAttribute('aria-invalid')).toBe('true');
  });

  it('shows nothing under a field that has not been left or submitted', () => {
    openPassword();
    type(input('Email'), 'an@');
    expect(input('Email').hasAttribute('aria-invalid')).toBe(false);
    expect(alerts()).toEqual([]);
  });

  it('drops a second submit while the first is in flight, and names the pending state', async () => {
    let finish: () => void = () => undefined;
    const onSignIn = vi.fn(() => new Promise<void>((resolve) => (finish = resolve)));
    openPassword({ onSignIn });
    type(input('Email'), 'an@example.com');
    type(input('Mật khẩu'), 'matkhau1');

    submit();
    submit();
    expect(onSignIn).toHaveBeenCalledTimes(1);
    expect(onSignIn).toHaveBeenCalledWith('an@example.com', 'matkhau1');
    const pending = button('Đang đăng nhập…');
    expect(pending.getAttribute('aria-disabled')).toBe('true');
    expect(pending.hasAttribute('disabled')).toBe(false);

    await act(async () => {
      finish();
      await Promise.resolve();
    });
    expect(button('Đăng nhập').getAttribute('aria-disabled')).toBe('false');
    submit();
    expect(onSignIn).toHaveBeenCalledTimes(2);
  });

  it('pasting is not blocked on any field', () => {
    openPassword();
    for (const label of ['Email', 'Mật khẩu']) {
      const field = input(label);
      const paste = new Event('paste', { bubbles: true, cancelable: true });
      field.dispatchEvent(paste);
      expect(paste.defaultPrevented).toBe(false);
      expect(field.getAttribute('onpaste')).toBeNull();
    }
  });

  it('forgot password is still here, and returns to the password screen', () => {
    openPassword({ onRequestPasswordReset: () => Promise.resolve({ kind: 'sent' }) });
    act(() => button('Quên mật khẩu?').click());
    expect(headings()).toEqual(['Đặt lại mật khẩu']);
    act(() => button('Quay lại đăng nhập').click());
    expect(headings()).toEqual(['Đăng nhập bằng mật khẩu']);
  });
});

describe("SignInPage — the provider's answer", () => {
  const generic: MessageKey = 'auth.error.invalidCredentials';
  const openPasswordThenError = (props: Partial<SignInPageProps> = {}) => {
    openPassword(props);
    // A mode switch hides a stale answer; a fresh `error` arrives after it.
    render({ ...props });
  };

  it('is one alert with the generic sentence, whatever the account', async () => {
    const onSignIn = vi.fn(() => Promise.resolve());
    openPassword({ onSignIn });
    type(input('Email'), 'an@example.com');
    type(input('Mật khẩu'), 'sai-mat-khau1');
    submit();
    render({ onSignIn, error: generic });
    await flush();
    expect(alerts()).toHaveLength(1);
    expect(alerts()[0]?.textContent).toBe('Email hoặc mật khẩu không đúng.');
  });

  it('goes away as soon as the person edits a field', async () => {
    const onSignIn = vi.fn(() => Promise.resolve());
    openPassword({ onSignIn });
    type(input('Email'), 'an@example.com');
    type(input('Mật khẩu'), 'sai-mat-khau1');
    submit();
    render({ onSignIn, error: generic });
    await flush();
    type(input('Email'), 'a');
    expect(alerts()).toEqual([]);
  });

  it('takes focus after the attempt that earned it', async () => {
    const onSignIn = vi.fn(() => Promise.resolve());
    openPasswordThenError({ onSignIn, error: null });
    type(input('Email'), 'an@example.com');
    type(input('Mật khẩu'), 'sai-mat-khau1');
    submit();
    render({ onSignIn, error: generic });
    await flush();
    expect(document.activeElement).toBe(alerts()[0]);
    expect(alerts()[0]?.textContent).toBe('Email hoặc mật khẩu không đúng.');
  });
});

describe('SignInPage — screen 3, the name (new accounts only)', () => {
  const renderName = (props: Partial<SignInPageProps> = {}) =>
    render({ needsProfile: true, onCompleteProfile: () => Promise.resolve(null), ...props });

  it('opens on the name step, with one h1, and asks for no email or password', () => {
    renderName();
    expect(headings()).toEqual(['Chúng tôi nên gọi bạn là gì?']);
    expect(queryInput('Email')).toBeNull();
    expect(queryInput('Mật khẩu')).toBeNull();
    expect(input('Tên hiển thị').getAttribute('autocomplete')).toBe('name');
    expect(input('Tên hiển thị').required).toBe(true);
  });

  it('puts the cursor in the name field', () => {
    renderName();
    expect(document.activeElement).toBe(input('Tên hiển thị'));
  });

  it('the name is required: an empty submit saves nothing and says so', () => {
    const onCompleteProfile = vi.fn(() => Promise.resolve(null));
    renderName({ onCompleteProfile });
    submit();
    expect(onCompleteProfile).not.toHaveBeenCalled();
    expect(input('Tên hiển thị').getAttribute('aria-invalid')).toBe('true');
    expect(alerts()).toHaveLength(1);
  });

  it('saves the trimmed name', async () => {
    const onCompleteProfile = vi.fn(() => Promise.resolve(null));
    renderName({ onCompleteProfile });
    type(input('Tên hiển thị'), '  Hoàng Phú ');
    submit();
    await flush();
    expect(onCompleteProfile).toHaveBeenCalledWith('Hoàng Phú');
  });

  it('shows why a name could not be saved, and stays on the step', async () => {
    renderName({ onCompleteProfile: () => Promise.resolve('auth.error.profileSaveFailed') });
    type(input('Tên hiển thị'), 'Phú');
    submit();
    await flush();
    expect(alerts()[0]?.textContent).toBe('Không thể lưu tên của bạn. Hãy thử lại.');
    expect(headings()).toEqual(['Chúng tôi nên gọi bạn là gì?']);
  });

  it('the photo is optional: it is shown when supplied, and is never required to continue', async () => {
    const onCompleteProfile = vi.fn(() => Promise.resolve(null));
    renderName({ onCompleteProfile, photoPicker: createElement('div', { id: 'photo-slot' }, 'picker') });
    expect(container.querySelector('#photo-slot')).not.toBeNull();
    expect(container.textContent).toContain('Ảnh đại diện (không bắt buộc)');
    type(input('Tên hiển thị'), 'Phú');
    submit();
    await flush();
    expect(onCompleteProfile).toHaveBeenCalledTimes(1);
  });

  it('lets someone who is not the account owner leave', () => {
    const onSignOut = vi.fn(() => Promise.resolve());
    renderName({ onSignOut });
    act(() => button('Không phải bạn? Đăng xuất').click());
    expect(onSignOut).toHaveBeenCalledTimes(1);
  });

  it('is reached from the code screen when the parent says the verified session needs a name', async () => {
    await reachCodeScreen();
    render({ needsProfile: true, onCompleteProfile: () => Promise.resolve(null) });
    await flush();
    expect(headings()).toEqual(['Chúng tôi nên gọi bạn là gì?']);
  });
});

describe('SignInPage — creating an account lives inside the password screen', () => {
  const openRegister = (props: Partial<SignInPageProps> = {}) => {
    openPassword(props);
    act(() => button('Tạo tài khoản mới').click());
  };

  it('is one button away from the password screen and opens a form with its own h1', () => {
    openRegister();
    expect(headings()).toEqual(['Tạo tài khoản của bạn']);
    expect(input('Email').getAttribute('autocomplete')).toBe('username');
    expect(input('Mật khẩu').getAttribute('autocomplete')).toBe('new-password');
    expect(input('Xác nhận mật khẩu mới').getAttribute('autocomplete')).toBe('new-password');
    expect(document.activeElement).toBe(input('Email'));
  });

  it('an empty submit asks nothing of the server and lists the missing fields; the name is optional', () => {
    const onSignUp = vi.fn(() => Promise.resolve(null));
    openRegister({ onSignUp });
    submit();
    expect(onSignUp).not.toHaveBeenCalled();
    expect(alerts()[0]?.textContent).toContain('Có 2 điều cần sửa');
  });

  it('checks the password rules and that both passwords match before asking', () => {
    const onSignUp = vi.fn(() => Promise.resolve(null));
    openRegister({ onSignUp });
    type(input('Email'), 'an@example.com');
    type(input('Mật khẩu'), 'matkhau1');
    type(input('Xác nhận mật khẩu mới'), 'matkhau2');
    submit();
    expect(onSignUp).not.toHaveBeenCalled();
    expect(input('Xác nhận mật khẩu mới').getAttribute('aria-invalid')).toBe('true');
  });

  it('creates the account with the normalised address and the trimmed name', async () => {
    const onSignUp = vi.fn(() => Promise.resolve(null));
    openRegister({ onSignUp });
    type(input('Email'), '  AN@Example.com ');
    type(input('Tên hiển thị'), '  An ');
    type(input('Mật khẩu'), 'matkhau1');
    type(input('Xác nhận mật khẩu mới'), 'matkhau1');
    submit();
    await flush();
    expect(onSignUp).toHaveBeenCalledWith('an@example.com', 'matkhau1', 'An');
  });

  it('without a name, asks for none (the server derives one from the address)', async () => {
    const onSignUp = vi.fn(() => Promise.resolve(null));
    openRegister({ onSignUp });
    type(input('Email'), 'an@example.com');
    type(input('Mật khẩu'), 'matkhau1');
    type(input('Xác nhận mật khẩu mới'), 'matkhau1');
    submit();
    await flush();
    expect(onSignUp).toHaveBeenCalledWith('an@example.com', 'matkhau1', undefined);
  });

  it('an account that needs confirming returns to the password screen with the notice', async () => {
    openRegister({ onSignUp: () => Promise.resolve({ key: 'auth.checkYourEmail' }) });
    type(input('Email'), 'an@example.com');
    type(input('Mật khẩu'), 'matkhau1');
    type(input('Xác nhận mật khẩu mới'), 'matkhau1');
    submit();
    await flush();
    expect(headings()).toEqual(['Đăng nhập bằng mật khẩu']);
    expect(statuses().join(' ')).toContain('Đã tạo tài khoản');
    expect(input('Email').value).toBe('an@example.com');
    expect(input('Mật khẩu').value).toBe('');
  });

  it('Back returns to the password screen', () => {
    openRegister();
    act(() => button('Quay lại đăng nhập').click());
    expect(headings()).toEqual(['Đăng nhập bằng mật khẩu']);
  });
});

describe('SignInPage — the code step after Google (D-155)', () => {
  const google = (sentAt: number | null = Date.now()) => ({ email: 'an@example.com', sentAt });
  const resendButton = () =>
    [...container.querySelectorAll('button')].find(
      (candidate) =>
        candidate.textContent?.startsWith('Gửi mã mới') || candidate.textContent === 'Gửi lại mã',
    );

  it('opens on the code step, not the landing, with the address masked and no other choice', () => {
    render({ googleCode: google(), onSignInWithOAuth: () => Promise.resolve() });
    expect(headings()).toEqual(['Kiểm tra email của bạn']);
    expect(container.textContent).toContain('Google đã xác nhận a***@example.com');
    expect(container.textContent).not.toContain('an@example.com');
    expect(queryButton('Tiếp tục với Google')).toBeUndefined();
    expect(queryInput('Email')).toBeNull();
    expect(document.activeElement).toBe(input('Mã 6 chữ số'));
  });

  it('offers Cancel, not "use a different email": the address is Google’s to give', () => {
    render({ googleCode: google() });
    expect(queryButton('Hủy và bắt đầu lại')).toBeDefined();
    expect(queryButton('Dùng email khác')).toBeUndefined();
  });

  it('verifies the code for Google’s address, by itself at the sixth digit', () => {
    const onVerifyEmailOtp = vi.fn(() => Promise.resolve());
    render({ googleCode: google(), onVerifyEmailOtp });
    type(input('Mã 6 chữ số'), '12345');
    expect(onVerifyEmailOtp).not.toHaveBeenCalled();
    type(input('Mã 6 chữ số'), '123456');
    expect(onVerifyEmailOtp).toHaveBeenCalledWith('an@example.com', '123456');
  });

  it('a wrong or expired code is one alert; the step, the field and the cursor stay', async () => {
    render({ googleCode: google(), error: null });
    type(input('Mã 6 chữ số'), '000000');
    render({ googleCode: google(), error: 'auth.error.invalidOtp' });
    await flush();
    expect(alerts()).toHaveLength(1);
    expect(alerts()[0]?.textContent).toContain('Mã không đúng hoặc đã hết hạn');
    expect(headings()).toEqual(['Kiểm tra email của bạn']);
    expect(input('Mã 6 chữ số').value).toBe('000000');
    expect(document.activeElement).toBe(input('Mã 6 chữ số'));
  });

  it('counts down from the moment the code went out and unlocks after 60 s', () => {
    vi.useFakeTimers();
    render({ googleCode: google(Date.now() - 20_000) });
    expect(resendButton()?.textContent).toBe('Gửi mã mới sau 0:40');
    expect(resendButton()?.hasAttribute('disabled')).toBe(true);
    render({ googleCode: google(Date.now() - 61_000) });
    expect(resendButton()?.textContent).toBe('Gửi lại mã');
    expect(resendButton()?.hasAttribute('disabled')).toBe(false);
  });

  it('a reload that lost the send time still lets the person ask again at once', () => {
    render({ googleCode: google(null) });
    expect(resendButton()?.hasAttribute('disabled')).toBe(false);
  });

  it('a resend goes through the Google route, never the account-creating one', async () => {
    const onResendGoogleCode = vi.fn(() => Promise.resolve(sent));
    const onRequestEmailOtp = vi.fn(() => Promise.resolve(sent));
    render({ googleCode: google(Date.now() - 61_000), onResendGoogleCode, onRequestEmailOtp });
    type(input('Mã 6 chữ số'), '123');
    await act(async () => {
      resendButton()?.click();
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(onResendGoogleCode).toHaveBeenCalledTimes(1);
    expect(onRequestEmailOtp).not.toHaveBeenCalled();
    expect(input('Mã 6 chữ số').value).toBe('');
    expect(statuses().join(' ')).toContain('Nếu địa chỉ hợp lệ');
  });

  it('a resend refused for rate limit says so in plain words', async () => {
    const onResendGoogleCode = vi.fn(() => Promise.resolve(null));
    render({ googleCode: google(Date.now() - 61_000), onResendGoogleCode });
    await act(async () => {
      resendButton()?.click();
      await Promise.resolve();
      await Promise.resolve();
    });
    // The parent reports why through `error`, as `useAuth` does.
    render({
      googleCode: google(Date.now()),
      onResendGoogleCode,
      error: 'auth.google.codeRateLimited',
    });
    await flush();
    expect(alerts()[0]?.textContent).toContain('Bạn vừa yêu cầu quá nhiều mã');
    expect(alerts()[0]?.textContent).not.toMatch(/429|over_email_send_rate_limit/);
  });

  it('a first code refused for rate limit opens the step with the reason in an alert', () => {
    render({ googleCode: google(), error: 'auth.google.codeRateLimited' });
    expect(alerts()[0]?.textContent).toContain('Bạn vừa yêu cầu quá nhiều mã');
    expect(headings()).toEqual(['Kiểm tra email của bạn']);
  });

  it('Cancel leaves through the parent, and the landing is back when the code step is gone', () => {
    const onCancelGoogleCode = vi.fn();
    render({ googleCode: google(), onCancelGoogleCode, onSignInWithOAuth: () => Promise.resolve() });
    act(() => button('Hủy và bắt đầu lại').click());
    expect(onCancelGoogleCode).toHaveBeenCalledTimes(1);
    expect(headings()).toEqual(['Đăng nhập']);
    // The parent then drops the step; the page stays on the landing.
    render({ onSignInWithOAuth: () => Promise.resolve() });
    expect(headings()).toEqual(['Đăng nhập']);
    expect(queryButton('Tiếp tục với Google')).toBeDefined();
  });

  it('is shown when the app says a code is waiting, even after the page was already open', () => {
    render({ onSignInWithOAuth: () => Promise.resolve() });
    expect(headings()).toEqual(['Đăng nhập']);
    render({ googleCode: google(), onSignInWithOAuth: () => Promise.resolve() });
    expect(headings()).toEqual(['Kiểm tra email của bạn']);
    expect(container.textContent).toContain('Google đã xác nhận');
  });
});

describe('SignInPage — send reset link: feedback and resend wait (FR-1.7)', () => {
  const SENT_TEXT =
    'Nếu tài khoản tồn tại với an@example.com, chúng tôi đã gửi liên kết. Hãy kiểm tra cả thư rác.';
  const submitButton = () => container.querySelector<HTMLButtonElement>('button[type="submit"]')!;
  const advance = (ms: number) => act(() => vi.advanceTimersByTime(ms));

  const openForgot = (onRequestPasswordReset: NonNullable<SignInPageProps['onRequestPasswordReset']>) => {
    openPassword({ onRequestPasswordReset });
    act(() => button('Quên mật khẩu?').click());
    type(input('Email'), 'an@example.com');
  };

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval', 'setTimeout', 'clearTimeout'] });
    vi.setSystemTime(new Date('2026-11-20T10:00:00Z'));
  });

  it('shows a busy label while sending, drops a second press, then confirms in a polite status', async () => {
    let finish: (outcome: { kind: 'sent' }) => void = () => undefined;
    const onRequestPasswordReset = vi.fn(
      () => new Promise<{ kind: 'sent' }>((resolve) => (finish = resolve)),
    );
    openForgot(onRequestPasswordReset);
    // The live region is on the page before its text arrives.
    expect(container.querySelector('[role="status"][aria-live="polite"]')).not.toBeNull();

    submit();
    expect(submitButton().textContent).toBe('Đang gửi liên kết…');
    expect(submitButton().getAttribute('aria-disabled')).toBe('true');
    expect(submitButton().getAttribute('aria-busy')).toBe('true');
    submit();
    expect(onRequestPasswordReset).toHaveBeenCalledTimes(1);

    finish({ kind: 'sent' });
    await flush();
    expect(statuses()).toContain(SENT_TEXT);
    expect(container.querySelector('[role="status"][aria-live="polite"]')?.textContent).toBe(SENT_TEXT);
    expect(alerts()).toEqual([]);
  });

  it('then locks for 60 s with a countdown on the button, which the live regions never repeat', async () => {
    const onRequestPasswordReset = vi.fn(() => Promise.resolve({ kind: 'sent' } as const));
    openForgot(onRequestPasswordReset);
    submit();
    await flush();
    expect(submitButton().textContent).toBe('Gửi lại sau 1:00');
    expect(submitButton().getAttribute('aria-disabled')).toBe('true');

    submit();
    await flush();
    expect(onRequestPasswordReset).toHaveBeenCalledTimes(1);

    const heard: string[] = [];
    for (let tick = 0; tick < 5; tick += 1) {
      advance(1000);
      heard.push(...statuses().filter((text): text is string => text !== null && /\d:\d\d/.test(text)));
    }
    expect(submitButton().textContent).toBe('Gửi lại sau 0:55');
    expect(heard).toEqual([]);

    advance(55_000);
    expect(submitButton().textContent).toBe('Gửi lại liên kết');
    expect(submitButton().getAttribute('aria-disabled')).toBe('false');
    // The end of the wait is announced once.
    expect(statuses()).toContain('Bạn có thể gửi lại liên kết ngay bây giờ.');

    submit();
    await flush();
    expect(onRequestPasswordReset).toHaveBeenCalledTimes(2);
    expect(submitButton().textContent).toBe('Gửi lại sau 1:00');
  });

  it('a rate limit says so in one alert and restarts the wait; it is not a confirmation', async () => {
    const onRequestPasswordReset = vi.fn(() => Promise.resolve({ kind: 'rateLimited' } as const));
    openForgot(onRequestPasswordReset);
    submit();
    await flush();
    expect(alerts()).toHaveLength(1);
    expect(alerts()[0]?.textContent).toBe('Bạn thao tác quá nhanh. Hãy đợi khoảng một phút rồi thử lại.');
    expect(statuses()).not.toContain(SENT_TEXT);
    expect(submitButton().textContent).toBe('Gửi lại sau 1:00');
    advance(60_000);
    expect(submitButton().textContent).toBe('Gửi liên kết đặt lại');
  });

  it('a lost connection is an alert and does not start a wait', async () => {
    openForgot(() => Promise.resolve({ kind: 'failed', errorKey: 'auth.error.network' } as const));
    submit();
    await flush();
    expect(alerts()).toHaveLength(1);
    expect(submitButton().textContent).toBe('Gửi liên kết đặt lại');
    expect(submitButton().getAttribute('aria-disabled')).toBe('false');
  });

  it('a corrected address is not held back by the wait the wrong one started', async () => {
    const onRequestPasswordReset = vi.fn(() => Promise.resolve({ kind: 'sent' } as const));
    openForgot(onRequestPasswordReset);
    submit();
    await flush();
    type(input('Email'), 'binh@example.com');
    expect(submitButton().textContent).toBe('Gửi liên kết đặt lại');
    submit();
    await flush();
    expect(onRequestPasswordReset).toHaveBeenLastCalledWith('binh@example.com');
  });
});
