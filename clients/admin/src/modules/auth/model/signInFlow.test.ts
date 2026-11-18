import { describe, expect, it } from 'vitest';
import { LANDING, initialFlow, nextFlow } from './signInFlow';
import type { Flow, FlowEvent, Screen } from './signInFlow';

const password: Flow = { screen: 'password', origin: null };
const codeEmail: Flow = { screen: 'codeEmail', origin: null };
const codeByEmail: Flow = { screen: 'code', origin: 'email' };
const codeByGoogle: Flow = { screen: 'code', origin: 'google' };

describe('admin sign-in flow', () => {
  it('opens on the landing, or on the code step when a Google return is waiting for its code', () => {
    expect(initialFlow(false)).toEqual(LANDING);
    expect(initialFlow(true)).toEqual(codeByGoogle);
  });

  it('landing → password → emailed code → code, and back out the same way', () => {
    let flow = nextFlow(LANDING, 'choosePassword');
    expect(flow).toEqual(password);
    flow = nextFlow(flow, 'chooseEmailCode');
    expect(flow).toEqual(codeEmail);
    flow = nextFlow(flow, 'codeSent');
    expect(flow).toEqual(codeByEmail);
    flow = nextFlow(flow, 'differentEmail');
    expect(flow).toEqual(codeEmail);
    expect(nextFlow(flow, 'back')).toEqual(password);
    expect(nextFlow(password, 'back')).toEqual(LANDING);
  });

  it('a Google return lands on the code step, and cancelling goes back to the landing', () => {
    expect(nextFlow(LANDING, 'googleCodeStarted')).toEqual(codeByGoogle);
    expect(nextFlow(codeByGoogle, 'googleCodeCancelled')).toEqual(LANDING);
  });

  it('there is no way to back out of the Google code step into a typed-address screen', () => {
    expect(nextFlow(codeByGoogle, 'back')).toEqual(codeByGoogle);
    expect(nextFlow(codeByGoogle, 'differentEmail')).toEqual(codeByGoogle);
  });

  it('cancelling Google does not move someone who is not on its code step', () => {
    expect(nextFlow(password, 'googleCodeCancelled')).toEqual(password);
  });

  it('events that make no sense on a screen leave it where it is', () => {
    expect(nextFlow(LANDING, 'chooseEmailCode')).toEqual(LANDING);
    expect(nextFlow(LANDING, 'codeSent')).toEqual(LANDING);
    expect(nextFlow(password, 'choosePassword')).toEqual(password);
  });

  it('no screen, from any start and any event, is a place to create an account', () => {
    const screens: Screen[] = ['landing', 'password', 'codeEmail', 'code'];
    const events: FlowEvent[] = [
      'choosePassword',
      'chooseEmailCode',
      'back',
      'codeSent',
      'differentEmail',
      'googleCodeStarted',
      'googleCodeCancelled',
    ];
    const starts: Flow[] = [LANDING, password, codeEmail, codeByEmail, codeByGoogle];
    for (const start of starts) {
      for (const event of events) {
        expect(screens).toContain(nextFlow(start, event).screen);
      }
    }
  });
});
