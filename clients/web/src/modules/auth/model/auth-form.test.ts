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
  it('pairs the email with the password on sign-in and sign-up', () => {
    expect(autocompleteFor('signIn', 'email')).toBe('username');
    expect(autocompleteFor('signUp', 'email')).toBe('username');
    expect(autocompleteFor('forgotPassword', 'email')).toBe('email');
    expect(autocompleteFor('otpRequest', 'email')).toBe('email');
  });

  it('asks for the saved password on sign-in and a fresh one on sign-up and reset', () => {
    expect(autocompleteFor('signIn', 'password')).toBe('current-password');
    expect(autocompleteFor('signUp', 'password')).toBe('new-password');
    expect(autocompleteFor('resetPassword', 'password')).toBe('new-password');
    expect(autocompleteFor('resetPassword', 'confirmPassword')).toBe('new-password');
  });

  it('marks the code as a one-time code and the name as a name', () => {
    expect(autocompleteFor('otpVerify', 'otpCode')).toBe('one-time-code');
    expect(autocompleteFor('signUp', 'displayName')).toBe('name');
  });
});

describe('validateFields', () => {
  it('sign-in judges the email and a non-empty password, never strength', () => {
    expect(validateFields('signIn', values({ email: 'an@example.com', password: 'x' }))).toEqual({});
    expect(validateFields('signIn', empty)).toEqual({
      email: 'auth.error.invalidEmail',
      password: 'auth.error.passwordRequired',
    });
  });

  it('sign-up reports the password rule that is broken, beside the password', () => {
    const errors = validateFields('signUp', values({ email: 'an@example.com', password: 'abcdefgh' }));
    expect(errors).toEqual({ password: 'auth.error.passwordMissingDigit' });
  });

  it('sign-up display name is optional but bounded', () => {
    const ok = { email: 'an@example.com', password: 'abcdefg1' };
    expect(validateFields('signUp', values(ok))).toEqual({});
    expect(validateFields('signUp', values({ ...ok, displayName: 'x'.repeat(80) }))).toEqual({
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

  it('the code step needs six digits', () => {
    expect(validateFields('otpVerify', values({ email: 'an@example.com', otpCode: '12345' }))).toEqual({
      otpCode: 'auth.error.invalidOtpCode',
    });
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

    const formOk: Record<AuthFormMode, (v: AuthFormValues) => boolean> = {
      signIn: (v) => validateSignInForm(v.email, v.password).ok,
      signUp: (v) => validateSignUpForm(v.email, v.password, v.displayName).ok,
      otpRequest: (v) => validateOtpRequestForm(v.email).ok,
      otpVerify: (v) => validateOtpVerifyForm(v.email, v.otpCode).ok,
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
  const errors = validateFields('signIn', empty); // email and password both wrong

  it('shows nothing before the first blur or submit', () => {
    expect(visibleErrors(NOTHING_REVEALED, errors)).toEqual({});
  });

  it('blur reveals that field only', () => {
    const revealed = reveal(NOTHING_REVEALED, errors, { type: 'blur', field: 'email' });
    expect(visibleErrors(revealed, errors)).toEqual({ email: 'auth.error.invalidEmail' });
  });

  it('blurring a valid field reveals nothing, so it stays quiet while edited', () => {
    const fine = validateFields('signIn', values({ email: 'an@example.com' }));
    const revealed = reveal(NOTHING_REVEALED, fine, { type: 'blur', field: 'email' });
    expect(revealed).toBe(NOTHING_REVEALED);
    // The person now types a wrong address: still nothing until the next blur.
    const typed = validateFields('signIn', values({ email: 'an@' }));
    expect(visibleErrors(revealed, typed)).toEqual({});
  });

  it('once revealed, an error is live: it follows the value and clears when fixed', () => {
    const revealed = reveal(NOTHING_REVEALED, errors, { type: 'blur', field: 'email' });
    const fixed = validateFields('signIn', values({ email: 'an@example.com' }));
    expect(visibleErrors(revealed, fixed)).toEqual({});
    const broken = validateFields('signIn', values({ email: 'an@' }));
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
    const errors = validateFields('signUp', values({ displayName: 'x'.repeat(80) }));
    const items = summaryItems(
      'signUp',
      visibleErrors(reveal(NOTHING_REVEALED, errors, { type: 'submit' }), errors),
    );
    expect(items.map((item) => item.field)).toEqual(['email', 'password', 'displayName']);
  });

  it('is empty when there is nothing to show', () => {
    expect(summaryItems('signIn', {})).toEqual([]);
  });
});

describe('fieldsForMode', () => {
  it('matches what each screen renders', () => {
    expect(fieldsForMode('resetPassword')).toEqual(['password', 'confirmPassword']);
    expect(fieldsForMode('otpVerify')).toEqual(['email', 'otpCode']);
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
});
