import type { AuthFormMode } from './rules';

/**
 * Which screen the web sign-in shows, and how a person moves between them.
 * Pure: the page reads this and draws; it holds no `if` of its own about order.
 *
 *   landing ──password──▶ password ──create account──▶ register
 *      │                     │ ──emailed code──▶ email ──sent──▶ code
 *      │                     └──forgot──▶ forgotPassword
 *      └─ Google (leaves the page; on return the app puts the person on `code`)
 *
 * The landing offers exactly two ways in (Google, email and password).
 * **Registration is inside the password screen**, not a tab beside it.
 * `name` (new accounts that came by an emailed code) and `resetPassword` (the
 * recovery link) are entered by the app, never by a choice.
 */
export type Screen = AuthFormMode;

/** Where the code on the `code` screen was sent from: a typed address, or the one Google vouched for. */
export type CodeOrigin = 'email' | 'google';

export interface Flow {
  readonly screen: Screen;
  readonly origin: CodeOrigin | null;
}

export type FlowEvent =
  | 'choosePassword'
  | 'chooseRegister'
  | 'chooseEmailCode'
  | 'chooseForgotPassword'
  | 'back'
  | 'codeSent'
  | 'differentEmail'
  | 'googleCodeStarted'
  | 'googleCodeCancelled'
  | 'needsProfile'
  | 'recovery';

export const LANDING: Flow = { screen: 'landing', origin: null };

const at = (screen: Screen): Flow => ({ screen, origin: null });

/** The page's first screen, from what the app already knows when it mounts. */
export function initialFlow(known: {
  readonly recovery?: boolean;
  readonly needsProfile?: boolean;
  readonly googleCode?: boolean;
}): Flow {
  if (known.recovery === true) return at('resetPassword');
  if (known.needsProfile === true) return at('name');
  if (known.googleCode === true) return { screen: 'code', origin: 'google' };
  return LANDING;
}

export function nextFlow(flow: Flow, event: FlowEvent): Flow {
  switch (event) {
    case 'recovery':
      return at('resetPassword');
    case 'needsProfile':
      return at('name');
    case 'googleCodeStarted':
      return { screen: 'code', origin: 'google' };
    case 'googleCodeCancelled':
      return flow.origin === 'google' ? LANDING : flow;
    case 'choosePassword':
      return flow.screen === 'landing' ? at('password') : flow;
    case 'chooseRegister':
      return flow.screen === 'password' ? at('register') : flow;
    case 'chooseEmailCode':
      return flow.screen === 'password' ? at('email') : flow;
    case 'chooseForgotPassword':
      return flow.screen === 'password' ? at('forgotPassword') : flow;
    case 'codeSent':
      return flow.screen === 'email' ? { screen: 'code', origin: 'email' } : flow;
    case 'differentEmail':
      return flow.screen === 'code' && flow.origin === 'email' ? at('email') : flow;
    case 'back':
      switch (flow.screen) {
        case 'password':
          return LANDING;
        case 'register':
        case 'email':
        case 'forgotPassword':
          return at('password');
        default:
          return flow;
      }
  }
}
