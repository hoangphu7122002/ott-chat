// @vitest-environment happy-dom
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import type { Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { I18nProvider } from '@admin/shared/i18n';

/** The admin sign-in form, at the level a person reaches it: attributes, focus, the second submit. */
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const signIn = vi.fn<(email: string, password: string) => Promise<boolean>>();
vi.mock('@admin/modules/auth/AuthProvider', () => ({ useAuth: () => ({ signIn }) }));

const { SignInPage } = await import('./SignInPage');

let container: HTMLElement;
let root: Root;

beforeEach(() => {
  signIn.mockReset();
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => {
    root.render(
      createElement(I18nProvider, {
        initialLocale: 'vi',
        children: createElement(SignInPage, { expired: false }),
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
