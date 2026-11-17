// @vitest-environment happy-dom
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import type { Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { I18nProvider } from '@web/shared/i18n';
import type { MessageKey } from '@web/shared/i18n';
import { SignInPage } from './SignInPage';
import type { SignInPageProps } from './SignInPage';

/**
 * What a person can reach on the sign-in form that `auth-form.test.ts` (pure
 * functions) cannot say: the attributes a password manager reads, the button
 * that is never disabled up-front, the summary that takes focus, and the
 * second submit that is dropped.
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
});

const render = (props: Partial<SignInPageProps> = {}) =>
  act(() => {
    root.render(
      createElement(
        I18nProvider,
        { initialLocale: 'vi' },
        createElement(SignInPage, {
          error: null,
          onSignIn: () => Promise.resolve(),
          onSignUp: () => Promise.resolve(null),
          ...props,
        }),
      ),
    );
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
    // React tracks the value itself; the native setter is what its onChange sees.
    const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
    set?.call(field, value);
    field.dispatchEvent(new Event('input', { bubbles: true }));
  });
const submit = () =>
  act(() => {
    container.querySelector('form')?.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
  });
const alerts = () => [...container.querySelectorAll('[role="alert"]')];

describe('SignInPage — what the browser and password manager are told', () => {
  it('pairs the email with a saved password on sign-in', () => {
    render();
    expect(input('Email').getAttribute('autocomplete')).toBe('username');
    expect(input('Mật khẩu').getAttribute('autocomplete')).toBe('current-password');
  });

  it('asks for a new password on sign-up', () => {
    render();
    act(() => button('Tạo tài khoản mới').click());
    expect(input('Mật khẩu').getAttribute('autocomplete')).toBe('new-password');
    expect(container.textContent).toContain('Ít nhất 8 ký tự');
  });

  it('shows and hides the password with a button that is not named by an aria-label', () => {
    render();
    const password = input('Mật khẩu');
    expect(password.type).toBe('password');
    const toggle = button('Hiện mật khẩu');
    expect(toggle.hasAttribute('aria-label')).toBe(false);
    act(() => toggle.click());
    expect(password.type).toBe('text');
    expect(button('Ẩn mật khẩu')).toBeDefined();
  });
});

describe('SignInPage — submitting', () => {
  it('does not disable the button before the first attempt', () => {
    render();
    const primary = button('Đăng nhập');
    expect(primary.hasAttribute('disabled')).toBe(false);
    expect(primary.getAttribute('aria-disabled')).toBe('false');
  });

  it('an empty submit calls nothing, lists what is wrong and moves focus to the summary', () => {
    const onSignIn = vi.fn(() => Promise.resolve());
    render({ onSignIn });
    submit();

    expect(onSignIn).not.toHaveBeenCalled();
    const [summary, ...rest] = alerts();
    expect(rest).toEqual([]);
    expect(document.activeElement).toBe(summary);
    expect(summary?.textContent).toContain('Có 2 điều cần sửa');

    // The same message sits next to its field, and the field says it is invalid.
    const email = input('Email');
    expect(email.getAttribute('aria-invalid')).toBe('true');
    const message = document.getElementById(email.getAttribute('aria-describedby') ?? '');
    expect(message?.textContent).toBe('Hãy nhập địa chỉ email hợp lệ.');
  });

  it('a summary entry moves focus to its field', () => {
    render();
    submit();
    const entry = [...(alerts()[0]?.querySelectorAll('button') ?? [])].find(
      (candidate) => candidate.textContent === 'Hãy nhập mật khẩu.',
    );
    act(() => entry?.click());
    expect(document.activeElement).toBe(input('Mật khẩu'));
  });

  it('errors are live once shown: fixing the email clears its error', () => {
    render();
    submit();
    type(input('Email'), 'an@example.com');
    expect(input('Email').hasAttribute('aria-invalid')).toBe(false);
    expect(input('Mật khẩu').getAttribute('aria-invalid')).toBe('true');
  });

  it('shows nothing under a field that has not been left or submitted', () => {
    render();
    type(input('Email'), 'an@');
    expect(input('Email').hasAttribute('aria-invalid')).toBe(false);
    expect(alerts()).toEqual([]);
  });

  it('drops a second submit while the first is in flight, and names the pending state', async () => {
    let finish: () => void = () => undefined;
    const onSignIn = vi.fn(() => new Promise<void>((resolve) => (finish = resolve)));
    render({ onSignIn });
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
    // And a new attempt is possible again.
    submit();
    expect(onSignIn).toHaveBeenCalledTimes(2);
  });

  it('pasting is not blocked on any field', () => {
    render();
    for (const label of ['Email', 'Mật khẩu']) {
      const field = input(label);
      const paste = new Event('paste', { bubbles: true, cancelable: true });
      field.dispatchEvent(paste);
      expect(paste.defaultPrevented).toBe(false);
      expect(field.getAttribute('onpaste')).toBeNull();
    }
  });
});

describe("SignInPage — the provider's answer", () => {
  const generic: MessageKey = 'auth.error.invalidCredentials';

  it('is one alert with the generic sentence, whatever the account', () => {
    render({ error: generic });
    expect(alerts()).toHaveLength(1);
    expect(alerts()[0]?.textContent).toBe('Email hoặc mật khẩu không đúng.');
  });

  it('goes away as soon as the person edits a field', () => {
    render({ error: generic });
    type(input('Email'), 'a');
    expect(alerts()).toEqual([]);
  });

  it('takes focus after the attempt that earned it', async () => {
    const onSignIn = vi.fn(() => Promise.resolve());
    render({ onSignIn, error: null });
    type(input('Email'), 'an@example.com');
    type(input('Mật khẩu'), 'sai-mat-khau1');
    submit();
    // The parent reports the failure the way `useAuth` does: a new `error` prop.
    render({ onSignIn, error: generic });
    await act(async () => {
      await Promise.resolve();
    });
    expect(document.activeElement).toBe(alerts()[0]);
    expect(alerts()[0]?.textContent).toBe('Email hoặc mật khẩu không đúng.');
  });
});
