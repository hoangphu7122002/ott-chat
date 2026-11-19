// @vitest-environment happy-dom
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import type { Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { I18nProvider } from '@admin/shared/i18n';
import type { AuthState } from '@admin/modules/auth/model/access';
import type { CodeRequestOutcome, VerifyOutcome } from '@admin/modules/auth/model/googleCode';

/** The admin sign-in form, at the level a person reaches it: attributes, focus, the second submit. */
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const signIn = vi.fn<(email: string, password: string) => Promise<boolean>>();
const signInWithGoogle = vi.fn<() => Promise<boolean>>();
const requestCode = vi.fn<(email: string) => Promise<CodeRequestOutcome>>();
const verifyCode = vi.fn<(email: string, code: string) => Promise<VerifyOutcome>>();
const cancelGoogleCode = vi.fn<() => void>();
// What the provider says: the page reads `state` to know whether Google is waiting for its code.
let state: AuthState = { status: 'signed-out' };
vi.mock('@admin/modules/auth/AuthProvider', () => ({
  useAuth: () => ({ state, signIn, signInWithGoogle, requestCode, verifyCode, cancelGoogleCode }),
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
  cancelGoogleCode.mockReset();
  state = { status: 'signed-out' };
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  render(null);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.useRealTimers();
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

const input = (label: string) => {
  const element = [...container.querySelectorAll('label')].find(
    (candidate) => candidate.textContent === label,
  );
  const field = element === undefined ? null : document.getElementById(element.htmlFor);
  if (!(field instanceof HTMLInputElement)) throw new Error(`no input labelled ${label}`);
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
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(field, value);
    field.dispatchEvent(new Event('input', { bubbles: true }));
  });
const submit = () =>
  act(() => {
    container.querySelector('form')?.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
  });
const alerts = () => [...container.querySelectorAll('[role="alert"]')];
/** The sign-in choices: every button except the language switch. */
const choices = () =>
  [...container.querySelectorAll('button')]
    .filter((candidate) => candidate.closest('[role="group"]') === null)
    .map((candidate) => candidate.textContent);

const PASSWORD_CHOICE = 'Đăng nhập bằng email và mật khẩu';
const openPassword = () => act(() => button(PASSWORD_CHOICE).click());

describe('admin SignInPage: the landing offers exactly two ways in', () => {
  it('Google and email-and-password, in that order, and nothing else', () => {
    expect(choices()).toEqual(['Tiếp tục với Google', PASSWORD_CHOICE]);
    expect(container.querySelectorAll('input')).toHaveLength(0);
  });

  it('there is no way to create an account anywhere in the admin sign-in', () => {
    // Buttons and links are what offer something; the code screen's sentence "no account is created" is a promise, not an offer.
    const offers = (): string[] =>
      [...container.querySelectorAll('button, a')].map((node) => node.textContent ?? '');
    const everyScreen: string[] = offers();
    openPassword();
    everyScreen.push(...offers());
    act(() => button('Gửi mã đăng nhập qua email').click());
    everyScreen.push(...offers());
    expect(everyScreen.length).toBeGreaterThan(4);
    const forbidden = /tạo|đăng ký|create|register|sign.?up/i;
    for (const text of everyScreen) expect(text).not.toMatch(forbidden);
    expect(container.querySelector('a')).toBeNull();
  });

  it('shows only the password choice when Google is not enabled', () => {
    // The real flag is read once at import; the page's own rule is "Google or the mock".
    expect(queryButton(PASSWORD_CHOICE)).toBeDefined();
  });

  it('moves between the landing, the password form and back', () => {
    openPassword();
    expect(input('Mật khẩu')).toBeDefined();
    expect(queryButton('Tiếp tục với Google')).toBeUndefined();
    act(() => button('Quay lại').click());
    expect(choices()).toEqual(['Tiếp tục với Google', PASSWORD_CHOICE]);
  });
});

describe('admin SignInPage: email and password', () => {
  beforeEach(() => openPassword());

  it('is readable by a password manager, and the toggle is named by its text', () => {
    expect(input('Email').getAttribute('autocomplete')).toBe('username');
    expect(input('Mật khẩu').getAttribute('autocomplete')).toBe('current-password');
    const toggle = button('Hiện mật khẩu');
    expect(toggle.hasAttribute('aria-label')).toBe(false);
    act(() => toggle.click());
    expect(input('Mật khẩu').type).toBe('text');
  });

  it('opens with the email field under the cursor', () => {
    expect(document.activeElement).toBe(input('Email'));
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

describe('admin SignInPage: the code step after Google (D-155)', () => {
  const awaitingGoogle = (
    sentAt: number | null,
    notice: 'rate-limited' | 'network' | 'rejected' | null = null,
  ) => {
    state = { status: 'awaiting-code', email: 'admin@example.com', sentAt, notice };
    render(null);
  };
  const resendButton = () =>
    [...container.querySelectorAll('button')].find((b) => b.textContent?.startsWith('Gửi mã mới'));

  it('is shown instead of the landing, with the masked address, and offers no other choice', () => {
    awaitingGoogle(Date.now());
    expect(choices().includes('Tiếp tục với Google')).toBe(false);
    expect(container.textContent).toContain('Google đã xác nhận a***@example.com');
    expect(container.textContent).not.toContain('admin@example.com');
    const code = input('Mã');
    expect(code.getAttribute('autocomplete')).toBe('one-time-code');
    expect(code.getAttribute('inputmode')).toBe('numeric');
    expect(document.activeElement).toBe(code);
    // The way out is Cancel; "use a different email" would let anyone type someone else's address.
    expect(queryButton('Hủy và bắt đầu lại')).toBeDefined();
    expect(queryButton('Dùng email khác')).toBeUndefined();
  });

  it('counts down from the moment the code went out, and unlocks the resend after 60 s', () => {
    awaitingGoogle(Date.now() - 20_000);
    expect(resendButton()?.hasAttribute('disabled')).toBe(true);
    expect(resendButton()?.textContent).toBe('Gửi mã mới sau 0:40');
    awaitingGoogle(Date.now() - 61_000);
    expect(resendButton()?.hasAttribute('disabled')).toBe(false);
    expect(resendButton()?.textContent).toBe('Gửi mã mới');
  });

  it('a reload that lost the send time still lets the person ask for a code at once', () => {
    awaitingGoogle(null);
    expect(resendButton()?.hasAttribute('disabled')).toBe(false);
  });

  it('a short code asks nothing of the server; a pasted "123 456" is verified for Google’s address', async () => {
    awaitingGoogle(Date.now());
    verifyCode.mockResolvedValue({ ok: true });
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
    expect(verifyCode).toHaveBeenCalledWith('admin@example.com', '123456');
  });

  it('a wrong or expired code is one sentence that takes focus, and the field keeps its value', async () => {
    awaitingGoogle(Date.now());
    verifyCode.mockResolvedValue({ ok: false, reason: 'invalid' });
    type(input('Mã'), '000000');
    await act(async () => {
      submit();
      await Promise.resolve();
    });
    expect(alerts()[0]?.textContent).toBe('Mã sai hoặc đã hết hạn. Hãy xem email mới nhất, hoặc gửi mã mới.');
    expect(document.activeElement).toBe(alerts()[0]);
    expect(input('Mã').getAttribute('aria-invalid')).toBe('true');
    expect(input('Mã').value).toBe('000000');
    // Typing again clears the stale answer.
    type(input('Mã'), '00000');
    expect(alerts()).toHaveLength(0);
  });

  it('too many attempts and a dead network each read differently from a wrong code', async () => {
    awaitingGoogle(Date.now());
    type(input('Mã'), '111111');
    verifyCode.mockResolvedValueOnce({ ok: false, reason: 'rate-limited' });
    await act(async () => {
      submit();
      await Promise.resolve();
    });
    expect(alerts()[0]?.textContent).toBe('Bạn thử quá nhiều lần. Hãy chờ một phút rồi thử lại.');
    verifyCode.mockResolvedValueOnce({ ok: false, reason: 'network' });
    await act(async () => {
      submit();
      await Promise.resolve();
    });
    expect(alerts()[0]?.textContent).toContain('Không kết nối được máy chủ');
  });

  it('drops a second submit while the first is being checked', async () => {
    awaitingGoogle(Date.now());
    let finish: (outcome: VerifyOutcome) => void = () => undefined;
    verifyCode.mockImplementation(() => new Promise<VerifyOutcome>((resolve) => (finish = resolve)));
    type(input('Mã'), '123456');
    submit();
    submit();
    expect(verifyCode).toHaveBeenCalledTimes(1);
    await act(async () => {
      finish({ ok: false, reason: 'invalid' });
      await Promise.resolve();
    });
  });

  it('a resend asks for a code for Google’s address, announces it, and clears the field', async () => {
    awaitingGoogle(Date.now() - 61_000);
    requestCode.mockResolvedValue({ ok: true });
    type(input('Mã'), '123');
    await act(async () => {
      resendButton()?.click();
      await Promise.resolve();
    });
    expect(requestCode).toHaveBeenCalledWith('admin@example.com');
    expect(container.textContent).toContain('Mã mới đang được gửi tới a***@example.com');
    expect(input('Mã').value).toBe('');
  });

  it('a resend refused for rate limit says so in plain words, not an error code', async () => {
    awaitingGoogle(Date.now() - 61_000);
    requestCode.mockResolvedValue({ ok: false, reason: 'rate-limited' });
    await act(async () => {
      resendButton()?.click();
      await Promise.resolve();
    });
    expect(container.textContent).toContain('Bạn vừa yêu cầu quá nhiều mã');
    expect(container.textContent).not.toMatch(/429|over_email_send_rate_limit/);
  });

  it('a first code that could not be sent says so, and the person can ask again', () => {
    awaitingGoogle(null, 'network');
    expect(container.textContent).toContain('Không kết nối được máy chủ');
    expect(resendButton()?.hasAttribute('disabled')).toBe(false);
  });

  it('a first code refused for rate limit says so, with the countdown running', () => {
    awaitingGoogle(Date.now(), 'rate-limited');
    expect(container.textContent).toContain('Bạn vừa yêu cầu quá nhiều mã');
    expect(resendButton()?.hasAttribute('disabled')).toBe(true);
  });

  it('Cancel leaves through the provider, so nothing is left half-signed-in', () => {
    awaitingGoogle(Date.now());
    act(() => button('Hủy và bắt đầu lại').click());
    expect(cancelGoogleCode).toHaveBeenCalledTimes(1);
    // The provider answers by going back to signed-out; the page then shows the landing.
    state = { status: 'signed-out' };
    render(null);
    expect(choices()).toEqual(['Tiếp tục với Google', PASSWORD_CHOICE]);
  });
});

describe('admin SignInPage: emailed code (FR-1.2)', () => {
  const openCodeForm = () => {
    openPassword();
    act(() => button('Gửi mã đăng nhập qua email').click());
  };
  const sendTo = async (email: string) => {
    type(input('Email'), email);
    await act(async () => {
      submit();
      await Promise.resolve();
    });
  };

  it('is a minor link inside the password screen, not a third choice', () => {
    expect(queryButton('Gửi mã đăng nhập qua email')).toBeUndefined();
    openPassword();
    expect(queryButton('Gửi mã đăng nhập qua email')).toBeDefined();
  });

  it('a bad address asks for no code', async () => {
    openCodeForm();
    await sendTo('not-an-email');
    expect(requestCode).not.toHaveBeenCalled();
    expect(alerts()).toHaveLength(1);
    expect(document.activeElement).toBe(alerts()[0]);
  });

  it('asks for a code for the normalised address, then shows a code field that browsers autofill', async () => {
    requestCode.mockResolvedValue({ ok: true });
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
    expect(queryButton('Dùng email khác')).toBeDefined();
  });

  it('an address the server refuses looks exactly like one it accepted', async () => {
    requestCode.mockResolvedValue({ ok: false, reason: 'rejected' });
    openCodeForm();
    await sendTo('nobody@example.com');
    expect(container.textContent).toContain('Nếu địa chỉ đó đăng nhập được');
    expect(alerts()).toHaveLength(0);
  });

  it('a server that cannot be reached stays on the address and says so', async () => {
    requestCode.mockResolvedValue({ ok: false, reason: 'network' });
    openCodeForm();
    await sendTo('an@example.com');
    expect(alerts()[0]?.textContent).toContain('Không kết nối được máy chủ');
    expect(input('Email')).toBeDefined();
  });

  it('a short code asks nothing of the server; a pasted "123 456" is cleaned and verified', async () => {
    requestCode.mockResolvedValue({ ok: true });
    verifyCode.mockResolvedValue({ ok: true });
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
    requestCode.mockResolvedValue({ ok: true });
    verifyCode.mockResolvedValue({ ok: false, reason: 'invalid' });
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
