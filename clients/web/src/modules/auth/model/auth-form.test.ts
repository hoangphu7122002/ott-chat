import { describe, expect, it } from 'vitest';
import {
  NOTHING_REVEALED,
  autocompleteFor,
  changePasswordFieldFor,
  fieldsForMode,
  reveal,
  summaryItems,
  validateFields,
  visibleErrors,
} from './auth-form';
import type { AuthFormValues } from './auth-form';
import {
  normaliseDisplayName,
  validateChangePasswordForm,
  validateNewPasswordForm,
  validateOtpRequestForm,
  validateOtpVerifyForm,
  validatePasswordResetRequestForm,
  validateSignInForm,
  validateSignUpForm,
} from './rules';
import type { AuthFormMode } from './rules';

const empty: AuthFormValues = { email: '', password: '', confirmPassword: '', displayName: '', otpCode: '' };
const values = (partial: Partial<AuthFormValues>): AuthFormValues => ({ ...empty, ...partial });

describe('autocompleteFor', () => {
  it('pairs the email with the password only on the password screen', () => {
    expect(autocompleteFor('password', 'email')).toBe('username');
    expect(autocompleteFor('email', 'email')).toBe('email');
    expect(autocompleteFor('forgotPassword', 'email')).toBe('email');
  });

  it('asks for the saved password to sign in and a fresh one on reset', () => {
    expect(autocompleteFor('password', 'password')).toBe('current-password');
    expect(autocompleteFor('resetPassword', 'password')).toBe('new-password');
    expect(autocompleteFor('resetPassword', 'confirmPassword')).toBe('new-password');
  });

  it('marks the code as a one-time code and the name as a name', () => {
    expect(autocompleteFor('code', 'otpCode')).toBe('one-time-code');
    expect(autocompleteFor('name', 'displayName')).toBe('name');
  });
});

describe('validateFields', () => {
  it('the password screen judges the email and a non-empty password, never strength', () => {
    expect(validateFields('password', values({ email: 'an@example.com', password: 'x' }))).toEqual({});
    expect(validateFields('password', empty)).toEqual({
      email: 'auth.error.invalidEmail',
      password: 'auth.error.passwordRequired',
    });
  });

  it('the email screen judges the address alone', () => {
    expect(validateFields('email', values({ email: 'an@example.com' }))).toEqual({});
    expect(validateFields('email', values({ password: 'ignored' }))).toEqual({
      email: 'auth.error.invalidEmail',
    });
  });

  it('the name step requires a name of 1-50 characters', () => {
    expect(validateFields('name', values({ displayName: 'An' }))).toEqual({});
    expect(validateFields('name', empty)).toEqual({ displayName: 'auth.error.invalidDisplayName' });
    expect(validateFields('name', values({ displayName: '   ' }))).toEqual({
      displayName: 'auth.error.invalidDisplayName',
    });
    expect(validateFields('name', values({ displayName: 'x'.repeat(80) }))).toEqual({
      displayName: 'auth.error.invalidDisplayName',
    });
  });

  it('reset puts the mismatch on the confirmation field', () => {
    expect(
      validateFields('resetPassword', values({ password: 'abcdefg1', confirmPassword: 'abcdefg2' })),
    ).toEqual({
      confirmPassword: 'auth.error.passwordMismatch',
    });
  });

  it('the code step needs six digits, and does not ask for the email again', () => {
    expect(validateFields('code', values({ email: 'an@example.com', otpCode: '12345' }))).toEqual({
      otpCode: 'auth.error.invalidOtpCode',
    });
    // The address was given on the previous screen: it is not this screen's field.
    expect(validateFields('code', values({ otpCode: '123456' }))).toEqual({});
  });

  it('never reports a field the mode does not show', () => {
    const errors = validateFields('forgotPassword', empty);
    expect(Object.keys(errors)).toEqual(['email']);
  });

  /**
   * The contract with `rules.ts`: the per-field check and the form-level
   * check must agree on whether a submission is acceptable, or the page would
   * show "no errors" and then refuse to submit (or the reverse).
   */
  describe('agrees with the form-level validators', () => {
    const emails = ['', 'nope', 'an@example.com', ' AN@Example.com '];
    const passwords = ['', 'short1', 'abcdefgh', '12345678', 'abcdefg1', 'x'.repeat(80)];
    const names = ['', 'An', ' ', 'x'.repeat(80)];
    const codes = ['', '12345', '123456', ' 123456 ', 'abcdef'];

    // The code screen's address is validated by the form-level check too, but is
    // not a field of the screen (it comes from the screen before), so the email
    // here is always a valid one.
    const formOk: Record<AuthFormMode, (v: AuthFormValues) => boolean> = {
      landing: () => true,
      register: (v) =>
        validateSignUpForm(v.email, v.password, v.displayName.trim() || undefined).ok &&
        v.confirmPassword === v.password,
      password: (v) => validateSignInForm(v.email, v.password).ok,
      email: (v) => validateOtpRequestForm(v.email).ok,
      code: (v) => validateOtpVerifyForm('an@example.com', v.otpCode).ok,
      name: (v) => normaliseDisplayName(v.displayName) !== null,
      forgotPassword: (v) => validatePasswordResetRequestForm(v.email).ok,
      resetPassword: (v) => validateNewPasswordForm(v.password, v.confirmPassword).ok,
    };

    for (const mode of Object.keys(formOk) as AuthFormMode[]) {
      it(`mode ${mode}`, () => {
        for (const email of emails)
          for (const password of passwords)
            for (const displayName of names)
              for (const otpCode of codes)
                for (const confirmPassword of [password, `${password}!`]) {
                  const v = { email, password, confirmPassword, displayName, otpCode };
                  const clean = Object.keys(validateFields(mode, v)).length === 0;
                  expect(clean, JSON.stringify({ mode, v })).toBe(formOk[mode](v));
                }
      });
    }
  });
});

describe('when an error is shown', () => {
  const errors = validateFields('password', empty); // email and password both wrong

  it('shows nothing before the first blur or submit', () => {
    expect(visibleErrors(NOTHING_REVEALED, errors)).toEqual({});
  });

  it('blur reveals that field only', () => {
    const revealed = reveal(NOTHING_REVEALED, errors, { type: 'blur', field: 'email' });
    expect(visibleErrors(revealed, errors)).toEqual({ email: 'auth.error.invalidEmail' });
  });

  it('blurring a valid field reveals nothing, so it stays quiet while edited', () => {
    const fine = validateFields('password', values({ email: 'an@example.com' }));
    const revealed = reveal(NOTHING_REVEALED, fine, { type: 'blur', field: 'email' });
    expect(revealed).toBe(NOTHING_REVEALED);
    // The person now types a wrong address: still nothing until the next blur.
    const typed = validateFields('password', values({ email: 'an@' }));
    expect(visibleErrors(revealed, typed)).toEqual({});
  });

  it('once revealed, an error is live: it follows the value and clears when fixed', () => {
    const revealed = reveal(NOTHING_REVEALED, errors, { type: 'blur', field: 'email' });
    const fixed = validateFields('password', values({ email: 'an@example.com' }));
    expect(visibleErrors(revealed, fixed)).toEqual({});
    const broken = validateFields('password', values({ email: 'an@' }));
    expect(visibleErrors(revealed, broken)).toEqual({ email: 'auth.error.invalidEmail' });
  });

  it('submit reveals every field that is wrong', () => {
    const revealed = reveal(NOTHING_REVEALED, errors, { type: 'submit' });
    expect(Object.keys(visibleErrors(revealed, errors))).toEqual(['email', 'password']);
  });

  it('revealing again returns the same set, so nothing re-renders', () => {
    const once = reveal(NOTHING_REVEALED, errors, { type: 'submit' });
    expect(reveal(once, errors, { type: 'submit' })).toBe(once);
  });
});

describe('summaryItems', () => {
  it('lists visible errors in the order the fields appear on screen', () => {
    const errors = validateFields('password', empty);
    const items = summaryItems(
      'password',
      visibleErrors(reveal(NOTHING_REVEALED, errors, { type: 'submit' }), errors),
    );
    expect(items.map((item) => item.field)).toEqual(['email', 'password']);
  });

  it('is empty when there is nothing to show', () => {
    expect(summaryItems('password', {})).toEqual([]);
  });
});

describe('fieldsForMode', () => {
  it('matches what each screen renders', () => {
    expect(fieldsForMode('landing')).toEqual([]);
    expect(fieldsForMode('register')).toEqual(['email', 'displayName', 'password', 'confirmPassword']);
    expect(fieldsForMode('email')).toEqual(['email']);
    expect(fieldsForMode('code')).toEqual(['otpCode']);
    expect(fieldsForMode('name')).toEqual(['displayName']);
    expect(fieldsForMode('password')).toEqual(['email', 'password']);
    expect(fieldsForMode('resetPassword')).toEqual(['password', 'confirmPassword']);
  });
});

describe('changePasswordFieldFor', () => {
  it('puts every error the form can return under a field', () => {
    const attempts: ReadonlyArray<readonly [string, string, string]> = [
      ['', 'abcdefg1', 'abcdefg1'],
      ['old', 'short1', 'short1'],
      ['old', 'abcdefgh', 'abcdefgh'],
      ['old', '12345678', '12345678'],
      ['old', 'x'.repeat(80), 'x'.repeat(80)],
      ['old', 'abcdefg1', 'abcdefg2'],
      ['abcdefg1', 'abcdefg1', 'abcdefg1'],
    ];
    const fields = attempts.map(([current, next, confirm]) => {
      const check = validateChangePasswordForm(current, next, confirm);
      expect(check.ok).toBe(false);
      return check.ok ? null : changePasswordFieldFor(check.errorKey);
    });
    expect(fields).toEqual([
      'currentPassword',
      'newPassword',
      'newPassword',
      'newPassword',
      'newPassword',
      'confirmPassword',
      'newPassword',
    ]);
  });

  it('knows the provider says the current password is wrong, and leaves a network failure unplaced', () => {
    expect(changePasswordFieldFor('profile.error.currentPasswordWrong')).toBe('currentPassword');
    expect(changePasswordFieldFor('auth.error.network')).toBeNull();
    expect(changePasswordFieldFor('profile.error.passwordUpdateFailed')).toBeNull();
  });

  it('puts a weak or leaked password under the new-password field, and the generic failure nowhere', () => {
    expect(changePasswordFieldFor('profile.error.passwordWeak')).toBe('newPassword');
    expect(changePasswordFieldFor('profile.error.passwordSetFailed')).toBeNull();
    expect(changePasswordFieldFor('profile.error.codeInvalid')).toBeNull();
  });
});
