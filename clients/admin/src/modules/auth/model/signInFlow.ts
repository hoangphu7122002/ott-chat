/**
 * Which screen the admin sign-in shows, and how a person moves between them.
 * Pure: the page reads this and draws; it holds no `if` of its own about order.
 *
 *   landing ──password──▶ password ──emailed code──▶ codeEmail ──sent──▶ code
 *      │                     ◀───────back────────────────┘
 *      └─ Google (leaves the page; on return the guard puts the person on `code`)
 *
 * There is **no screen for creating an account**: the admin app never makes one
 * (`shouldCreateUser: false`, FR-1.13), so no event here can reach one.
 */
export type Screen = 'landing' | 'password' | 'codeEmail' | 'code';

/** Where the code on the `code` screen was sent from: a typed address, or the one Google vouched for. */
export type CodeOrigin = 'email' | 'google';

export interface Flow {
  readonly screen: Screen;
  readonly origin: CodeOrigin | null;
}

export type FlowEvent =
  | 'choosePassword'
  | 'chooseEmailCode'
  | 'back'
  | 'codeSent'
  | 'differentEmail'
  | 'googleCodeStarted'
  | 'googleCodeCancelled';

export const LANDING: Flow = { screen: 'landing', origin: null };

/** The page's first screen: the code step when a Google return is waiting for its code, else the landing. */
export function initialFlow(awaitingGoogleCode: boolean): Flow {
  return awaitingGoogleCode ? { screen: 'code', origin: 'google' } : LANDING;
}

export function nextFlow(flow: Flow, event: FlowEvent): Flow {
  switch (event) {
    case 'googleCodeStarted':
      return { screen: 'code', origin: 'google' };
    case 'googleCodeCancelled':
      return flow.origin === 'google' ? LANDING : flow;
    case 'choosePassword':
      return flow.screen === 'landing' ? { screen: 'password', origin: null } : flow;
    case 'chooseEmailCode':
      return flow.screen === 'password' ? { screen: 'codeEmail', origin: null } : flow;
    case 'codeSent':
      return flow.screen === 'codeEmail' ? { screen: 'code', origin: 'email' } : flow;
    case 'differentEmail':
      return flow.screen === 'code' && flow.origin === 'email' ? { screen: 'codeEmail', origin: null } : flow;
    case 'back':
      switch (flow.screen) {
        case 'password':
          return LANDING;
        case 'codeEmail':
          return { screen: 'password', origin: null };
        default:
          return flow;
      }
  }
}
