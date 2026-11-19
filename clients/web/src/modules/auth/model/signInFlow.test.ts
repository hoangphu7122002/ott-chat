import { describe, expect, it } from 'vitest';
import { LANDING, initialFlow, nextFlow } from './signInFlow';
import type { Flow, FlowEvent } from './signInFlow';
import type { AuthFormMode } from './rules';

const at = (screen: AuthFormMode): Flow => ({ screen, origin: null });
const codeByEmail: Flow = { screen: 'code', origin: 'email' };
const codeByGoogle: Flow = { screen: 'code', origin: 'google' };

describe('web sign-in flow', () => {
  it('opens on the landing; the app can open it elsewhere (recovery link, new account, Google code)', () => {
    expect(initialFlow({})).toEqual(LANDING);
    expect(initialFlow({ recovery: true })).toEqual(at('resetPassword'));
    expect(initialFlow({ needsProfile: true })).toEqual(at('name'));
    expect(initialFlow({ googleCode: true })).toEqual(codeByGoogle);
    // A recovery link wins over everything: the person asked for it.
    expect(initialFlow({ recovery: true, needsProfile: true, googleCode: true })).toEqual(
      at('resetPassword'),
    );
  });

  it('landing → password → register, and back out the same way', () => {
    let flow = nextFlow(LANDING, 'choosePassword');
    expect(flow).toEqual(at('password'));
    flow = nextFlow(flow, 'chooseRegister');
    expect(flow).toEqual(at('register'));
    flow = nextFlow(flow, 'back');
    expect(flow).toEqual(at('password'));
    expect(nextFlow(flow, 'back')).toEqual(LANDING);
  });

  it('registration is reachable only from the password screen, never from the landing', () => {
    expect(nextFlow(LANDING, 'chooseRegister')).toEqual(LANDING);
    expect(nextFlow(at('email'), 'chooseRegister')).toEqual(at('email'));
  });

  it('password → emailed code → code → a different email', () => {
    let flow = nextFlow(at('password'), 'chooseEmailCode');
    expect(flow).toEqual(at('email'));
    flow = nextFlow(flow, 'codeSent');
    expect(flow).toEqual(codeByEmail);
    flow = nextFlow(flow, 'differentEmail');
    expect(flow).toEqual(at('email'));
    expect(nextFlow(flow, 'back')).toEqual(at('password'));
  });

  it('password → forgot password and back', () => {
    const flow = nextFlow(at('password'), 'chooseForgotPassword');
    expect(flow).toEqual(at('forgotPassword'));
    expect(nextFlow(flow, 'back')).toEqual(at('password'));
  });

  it('a Google return lands on the code step; cancelling goes back to the landing', () => {
    expect(nextFlow(LANDING, 'googleCodeStarted')).toEqual(codeByGoogle);
    expect(nextFlow(codeByGoogle, 'googleCodeCancelled')).toEqual(LANDING);
  });

  it('the Google code step has no way into a typed-address screen: its address is Google’s', () => {
    expect(nextFlow(codeByGoogle, 'differentEmail')).toEqual(codeByGoogle);
    expect(nextFlow(codeByGoogle, 'back')).toEqual(codeByGoogle);
  });

  it('cancelling Google does not move someone who is not on its code step', () => {
    expect(nextFlow(at('password'), 'googleCodeCancelled')).toEqual(at('password'));
    expect(nextFlow(codeByEmail, 'googleCodeCancelled')).toEqual(codeByEmail);
  });

  it('the app’s own events win from wherever the person is', () => {
    expect(nextFlow(at('password'), 'recovery')).toEqual(at('resetPassword'));
    expect(nextFlow(codeByEmail, 'needsProfile')).toEqual(at('name'));
  });

  it('events that make no sense on a screen leave it where it is', () => {
    expect(nextFlow(LANDING, 'codeSent')).toEqual(LANDING);
    expect(nextFlow(LANDING, 'back')).toEqual(LANDING);
    expect(nextFlow(at('password'), 'choosePassword')).toEqual(at('password'));
  });

  it('only one screen is a way to create an account, and one path leads to it', () => {
    const screens: AuthFormMode[] = [
      'landing',
      'password',
      'register',
      'email',
      'code',
      'name',
      'forgotPassword',
      'resetPassword',
    ];
    const events: FlowEvent[] = [
      'choosePassword',
      'chooseRegister',
      'chooseEmailCode',
      'chooseForgotPassword',
      'back',
      'codeSent',
      'differentEmail',
      'googleCodeStarted',
      'googleCodeCancelled',
      'needsProfile',
      'recovery',
    ];
    const reachingRegister = new Set<string>();
    for (const screen of screens) {
      for (const origin of [null, 'email', 'google'] as const) {
        for (const event of events) {
          const from: Flow = { screen, origin };
          if (nextFlow(from, event).screen === 'register' && screen !== 'register') {
            reachingRegister.add(`${screen}+${event}`);
          }
        }
      }
    }
    expect([...reachingRegister]).toEqual(['password+chooseRegister']);
  });
});
