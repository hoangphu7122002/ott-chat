import { describe, expect, it } from 'vitest';
import { canSubmitAdminSignIn } from './access';
import { NOTHING_REVEALED, revealAdminErrors, validateAdminSignIn, visibleAdminErrors } from './signInForm';

describe('validateAdminSignIn', () => {
  it('has no error exactly when the form can be submitted', () => {
    for (const email of ['', 'nope', 'admin@example.com', ' Admin@Example.com '])
      for (const password of ['', 'x']) {
        const clean = Object.keys(validateAdminSignIn(email, password)).length === 0;
        expect(clean, JSON.stringify({ email, password })).toBe(canSubmitAdminSignIn(email, password));
      }
  });

  it('puts each problem on its own field', () => {
    expect(validateAdminSignIn('nope', '')).toEqual({
      email: 'signIn.error.email',
      password: 'signIn.error.password',
    });
  });
});

describe('when an error is shown', () => {
  const errors = validateAdminSignIn('', '');

  it('nothing before the first blur or submit', () => {
    expect(visibleAdminErrors(NOTHING_REVEALED, errors)).toEqual({});
  });

  it('blur reveals that field only, and the error is then live', () => {
    const revealed = revealAdminErrors(NOTHING_REVEALED, errors, 'email');
    expect(visibleAdminErrors(revealed, errors)).toEqual({ email: 'signIn.error.email' });
    expect(visibleAdminErrors(revealed, validateAdminSignIn('a@example.com', ''))).toEqual({});
  });

  it('blurring a valid field reveals nothing', () => {
    const fine = validateAdminSignIn('a@example.com', '');
    expect(revealAdminErrors(NOTHING_REVEALED, fine, 'email')).toBe(NOTHING_REVEALED);
  });

  it('submit reveals everything that is wrong', () => {
    const revealed = revealAdminErrors(NOTHING_REVEALED, errors, 'submit');
    expect(Object.keys(visibleAdminErrors(revealed, errors))).toEqual(['email', 'password']);
  });
});
