// @vitest-environment happy-dom
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import type { Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { I18nProvider } from '@admin/shared/i18n';

/** The admin sign-in form, at the level a person reaches it: attributes, focus, the second submit. */
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const signIn = vi.fn<(email: string, password: string) => Promise<boolean>>();
const signInWithGoogle = vi.fn<() => Promise<boolean>>();
const requestCode = vi.fn<(email: string) => Promise<void>>();
const verifyCode = vi.fn<(email: string, code: string) => Promise<boolean>>();
vi.mock('@admin/modules/auth/AuthProvider', () => ({
  useAuth: () => ({ signIn, signInWithGoogle, requestCode, verifyCode }),
}));
// Read once, on first use: the button is hidden unless Google is enabled (as in the web app).
vi.stubEnv('VITE_GOOGLE_SIGN_IN', 'true');

const { SignInPage } = await import('./SignInPage');

let container: HTMLElement;
let root: Root;

beforeEach(() => {
  signIn.mockReset();
  signInWithGoogle.mockReset();
  requestCode.mockReset();
  verifyCode.mockReset();
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => {
    root.render(
      createElement(I18nProvider, {
        initialLocale: 'vi',
        children: createElement(SignInPage, { reason: null }),
      }),
    );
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
const submit = () =>
  act(() => {
    container.querySelector('form')?.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
  });
const alerts = () => [...container.querySelectorAll('[role="alert"]')];

describe('admin SignInPage', () => {
  it('is readable by a password manager, and the toggle is named by its text', () => {
    expect(input('Email').getAttribute('autocomplete')).toBe('username');
    expect(input('Mật khẩu').getAttribute('autocomplete')).toBe('current-password');
    const toggle = button('Hiện mật khẩu');
    expect(toggle.hasAttribute('aria-label')).toBe(false);
    act(() => toggle.click());
    expect(input('Mật khẩu').type).toBe('text');
  });

  it('an empty submit asks nothing of the server, lists what is wrong and takes focus', () => {
    expect(button('Đăng nhập').hasAttribute('disabled')).toBe(false);
    submit();
    expect(signIn).not.toHaveBeenCalled();
    expect(alerts()).toHaveLength(1);
    expect(document.activeElement).toBe(alerts()[0]);
    expect(input('Email').getAttribute('aria-invalid')).toBe('true');
  });

  it('a refusal is one generic sentence that never says whether the email exists', async () => {
    signIn.mockResolvedValue(false);
    type(input('Email'), 'nobody@example.com');
    type(input('Mật khẩu'), 'sai');
    await act(async () => {
      submit();
      await Promise.resolve();
    });
    expect(alerts()).toHaveLength(1);
    expect(alerts()[0]?.textContent).toBe('Email hoặc mật khẩu không đúng.');
    expect(document.activeElement).toBe(alerts()[0]);
  });

  it('drops a second submit while the first is in flight', async () => {
    let finish: (ok: boolean) => void = () => undefined;
    signIn.mockImplementation(() => new Promise<boolean>((resolve) => (finish = resolve)));
    type(input('Email'), 'admin@example.com');
    type(input('Mật khẩu'), 'dung');
    submit();
    submit();
    expect(signIn).toHaveBeenCalledTimes(1);
    expect(button('Đang đăng nhập…').getAttribute('aria-disabled')).toBe('true');
    await act(async () => {
      finish(false);
      await Promise.resolve();
    });
    expect(button('Đăng nhập').getAttribute('aria-disabled')).toBe('false');
  });
});

const render = (reason: 'expired' | 'oauth-failed' | null) =>
  act(() => {
    root.render(
      createElement(I18nProvider, {
        initialLocale: 'vi',
        children: createElement(SignInPage, { reason }),
      }),
    );
  });
const flush = () => act(async () => void (await Promise.resolve()));

describe('admin SignInPage: Continue with Google (FR-1.2)', () => {
  it('starts Google once, says it is redirecting, and drops a second click', async () => {
    let finish: (started: boolean) => void = () => undefined;
    signInWithGoogle.mockImplementation(() => new Promise<boolean>((resolve) => (finish = resolve)));
    act(() => button('Tiếp tục với Google').click());
    expect(button('Đang chuyển tới Google…').getAttribute('aria-busy')).toBe('true');
    act(() => button('Đang chuyển tới Google…').click());
    expect(signInWithGoogle).toHaveBeenCalledTimes(1);
    await act(async () => {
      finish(true);
      await Promise.resolve();
    });
    // Started: the browser is leaving, so the button stays in its busy state.
    expect(button('Đang chuyển tới Google…').getAttribute('aria-busy')).toBe('true');
  });

  it('a start that fails says so in an alert and offers the button again', async () => {
    signInWithGoogle.mockResolvedValue(false);
    act(() => button('Tiếp tục với Google').click());
    await flush();
    expect(alerts().map((a) => a.textContent)).toEqual([
      'Đăng nhập bằng Google chưa hoàn tất. Hãy thử lại, hoặc dùng email của bạn.',
    ]);
    expect(button('Tiếp tục với Google').getAttribute('aria-busy')).toBe('false');
  });

  it('a failed return from Google (reason oauth-failed) is announced', () => {
    render('oauth-failed');
    expect(alerts()).toHaveLength(1);
    expect(alerts()[0]?.textContent).toContain('Google');
  });

  it('a session that ended is a plain sentence, not an alert', () => {
    render('expired');
    expect(alerts()).toHaveLength(0);
    expect(container.textContent).toContain('Phiên đã kết thúc');
  });
});

describe('admin SignInPage: emailed code (FR-1.2)', () => {
  const openCodeForm = () => act(() => button('Gửi mã đăng nhập qua email').click());
  const sendTo = async (email: string) => {
    type(input('Email'), email);
    await act(async () => {
      submit();
      await Promise.resolve();
    });
  };

  it('a bad address asks for no code', async () => {
    openCodeForm();
    await sendTo('not-an-email');
    expect(requestCode).not.toHaveBeenCalled();
    expect(alerts()).toHaveLength(1);
    expect(document.activeElement).toBe(alerts()[0]);
  });

  it('asks for a code for the normalised address, then shows a code field that browsers autofill', async () => {
    requestCode.mockResolvedValue(undefined);
    openCodeForm();
    await sendTo('  An@Example.COM ');
    expect(requestCode).toHaveBeenCalledWith('an@example.com');
    const code = input('Mã');
    expect(code.getAttribute('autocomplete')).toBe('one-time-code');
    expect(code.getAttribute('inputmode')).toBe('numeric');
    // The notice never prints the whole address and does not claim an account exists.
    expect(container.textContent).toContain('a***@example.com');
    expect(container.textContent).toContain('Nếu địa chỉ đó đăng nhập được');
    // A resend is locked for the cooldown, with the time left in the button.
    const resend = [...container.querySelectorAll('button')].find((b) =>
      b.textContent?.startsWith('Gửi mã mới'),
    );
    expect(resend?.hasAttribute('disabled')).toBe(true);
    expect(resend?.textContent).toBe('Gửi mã mới sau 1:00');
  });

  it('a short code asks nothing of the server; a pasted "123 456" is cleaned and verified', async () => {
    requestCode.mockResolvedValue(undefined);
    verifyCode.mockResolvedValue(true);
    openCodeForm();
    await sendTo('an@example.com');

    type(input('Mã'), '12345');
    submit();
    expect(verifyCode).not.toHaveBeenCalled();
    expect(alerts()).toHaveLength(1);

    type(input('Mã'), '123 456');
    expect(input('Mã').value).toBe('123456');
    await act(async () => {
      submit();
      await Promise.resolve();
    });
    expect(verifyCode).toHaveBeenCalledWith('an@example.com', '123456');
  });

  it('a wrong or expired code is one sentence that takes focus, and the field stays', async () => {
    requestCode.mockResolvedValue(undefined);
    verifyCode.mockResolvedValue(false);
    openCodeForm();
    await sendTo('an@example.com');
    type(input('Mã'), '000000');
    await act(async () => {
      submit();
      await Promise.resolve();
    });
    expect(alerts()[0]?.textContent).toBe('Mã sai hoặc đã hết hạn. Hãy xem email mới nhất, hoặc gửi mã mới.');
    expect(document.activeElement).toBe(alerts()[0]);
    expect(input('Mã').getAttribute('aria-invalid')).toBe('true');
  });

  it('can go back to the password form', () => {
    openCodeForm();
    act(() => button('Dùng mật khẩu').click());
    expect(input('Mật khẩu')).toBeDefined();
  });
});
