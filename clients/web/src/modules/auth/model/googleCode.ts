/**
 * "Continue with Google" always ends with an emailed code (D-155, FR-1.2). Pure.
 *
 * Google (through Supabase) hands the browser a *session*. This app does not
 * keep it: it reads the verified email out of it, ends that session on this
 * device, asks Supabase for a 6-digit code to the same address, and counts
 * only the session `verifyOtp` returns as signed in. This file holds the rules
 * that flow runs on; `useAuth` and `services/pendingCode` do the I/O.
 *
 * A copy of `clients/admin/src/modules/auth/model/googleCode.ts` (the admin app
 * never imports from clients/web, nor this from there): the two must stay in step.
 * Only `codeFailureKey` at the end is this app's own.
 *
 * ### What the code is, and is not
 * A UX and identity choice: the person proves they control the mailbox, and
 * the app never trusts the OAuth session. It is **not** a server-enforced
 * second factor — the OAuth session was a valid token for the few moments it
 * existed, and the API does not know which login method made a token.
 */

import type { MessageKey } from '@web/shared/i18n';

/** Supabase's email OTP lifetime (Authentication > Email, `otp_expiry`): one hour. */
export const PENDING_CODE_TTL_MS = 60 * 60 * 1000;

/** Seconds between two codes for the same address (Supabase's same-user window). */
const SAME_USER_WINDOW_SECONDS = 60;

/**
 * The authentication methods that produced an access token: its `amr` claim,
 * `[{ method: 'oauth', timestamp }]` or, in older tokens, `['oauth']`.
 * `null` when the token cannot be read (not a JWT, no claim) — a caller must
 * decide what that means; see {@link isOAuthSession}.
 */
export function readAuthMethods(accessToken: string): readonly string[] | null {
  const payload = accessToken.split('.')[1];
  if (payload === undefined || payload.length === 0) return null;
  try {
    const base64 = payload.replace(/-/g, '+').replace(/_/g, '/');
    const json = atob(base64.padEnd(Math.ceil(base64.length / 4) * 4, '='));
    const claims: unknown = JSON.parse(json);
    if (typeof claims !== 'object' || claims === null) return null;
    const amr = (claims as { amr?: unknown }).amr;
    if (!Array.isArray(amr)) return null;
    const methods: string[] = [];
    for (const entry of amr as unknown[]) {
      if (typeof entry === 'string') methods.push(entry);
      else if (typeof entry === 'object' && entry !== null) {
        const method = (entry as { method?: unknown }).method;
        if (typeof method === 'string') methods.push(method);
      }
    }
    return methods;
  } catch {
    return null;
  }
}

/**
 * `true` for the session Google's redirect creates — the one this app discards.
 * A session made by `verifyOtp` says `otp` and a password one says `password`,
 * so a reload after the code keeps its session. A token that cannot be read
 * (`null`) is **not** treated as OAuth: every token GoTrue issues has the
 * claim, so an unreadable one is not Google's, and failing closed here would
 * sign out every legitimate session.
 */
export function isOAuthSession(methods: readonly string[] | null): boolean {
  return methods !== null && methods.includes('oauth');
}

/** What looking at the stored session found, as the guard needs it. */
export type SessionInspection =
  | { readonly status: 'none' }
  /** A session from a password or an emailed code: the guard may check it. */
  | { readonly status: 'trusted' }
  /** The session Google created. `email` is the address it vouches for; `null` if it carried none. */
  | { readonly status: 'oauth'; readonly email: string | null };

export type CodeFailure = 'rate-limited' | 'network' | 'rejected';

/** What asking for a code came to. */
export type CodeRequestOutcome =
  | { readonly ok: true }
  | { readonly ok: false; readonly reason: CodeFailure; readonly retryAfterSeconds?: number };

/** What entering a code came to. `invalid` is a wrong *or* expired code: Supabase says one thing for both. */
export type VerifyOutcome =
  { readonly ok: true } | { readonly ok: false; readonly reason: 'invalid' | 'rate-limited' | 'network' };

export interface AuthErrorLike {
  readonly message?: string | undefined;
  readonly status?: number | undefined;
  readonly code?: string | undefined;
  readonly name?: string | undefined;
}

const RATE_LIMIT_CODES = new Set(['over_email_send_rate_limit', 'over_request_rate_limit']);

/**
 * Sorts a Supabase auth error into the three things the screen distinguishes.
 * Anything it does not recognise is `rejected` — a refusal that is not the
 * person's to fix, and says nothing about whether the address has an account.
 */
export function classifyAuthError(error: AuthErrorLike): CodeFailure {
  const message = (error.message ?? '').toLowerCase();
  if (
    error.status === 429 ||
    (error.code !== undefined && RATE_LIMIT_CODES.has(error.code)) ||
    /rate limit|only request this after|too many/.test(message)
  ) {
    return 'rate-limited';
  }
  if (
    error.name === 'AuthRetryableFetchError' ||
    error.status === 0 ||
    /failed to fetch|network|load failed/.test(message)
  ) {
    return 'network';
  }
  return 'rejected';
}

/** `"…you can only request this after 42 seconds."` → `42`; `null` when it says nothing of the sort. */
export function retryAfterSeconds(message: string | undefined): number | null {
  const found = /after (\d+) seconds?/i.exec(message ?? '');
  const seconds = found?.[1] === undefined ? Number.NaN : Number(found[1]);
  return Number.isFinite(seconds) ? seconds : null;
}

export function toCodeRequestOutcome(error: AuthErrorLike | null): CodeRequestOutcome {
  if (error === null) return { ok: true };
  const reason = classifyAuthError(error);
  const wait = retryAfterSeconds(error.message);
  return wait === null || reason !== 'rate-limited'
    ? { ok: false, reason }
    : { ok: false, reason, retryAfterSeconds: wait };
}

export function toVerifyOutcome(error: AuthErrorLike | null): VerifyOutcome {
  if (error === null) return { ok: true };
  const reason = classifyAuthError(error);
  return { ok: false, reason: reason === 'rejected' ? 'invalid' : reason };
}

/**
 * When the last code went out, given what asking for one came to — the moment
 * the resend countdown counts from. A rate limit means a code went out recently,
 * so the wait Supabase names (or the full window when it names none) starts now;
 * a failure that sent nothing leaves the previous moment alone.
 */
export function sentAtAfter(
  outcome: CodeRequestOutcome,
  nowMs: number,
  previous: number | null,
): number | null {
  if (outcome.ok) return nowMs;
  if (outcome.reason === 'rate-limited') {
    const wait = Math.min(SAME_USER_WINDOW_SECONDS, outcome.retryAfterSeconds ?? SAME_USER_WINDOW_SECONDS);
    return nowMs - (SAME_USER_WINDOW_SECONDS - wait) * 1000;
  }
  return previous;
}

/** The code step after Google: where the code went, and what asking for it said. */
export interface AwaitingCode {
  readonly email: string;
  /** `null` while no code is known to have gone out: "send a new code" is then available at once. */
  readonly sentAt: number | null;
  /** Why the request for a code did not simply succeed, to say on the screen; `null` when it did. */
  readonly notice: CodeFailure | null;
}

export function afterCodeRequest(email: string, outcome: CodeRequestOutcome, nowMs: number): AwaitingCode {
  return {
    email,
    sentAt: sentAtAfter(outcome, nowMs, null),
    notice: outcome.ok ? null : outcome.reason,
  };
}

/**
 * What survives a reload on the code step: the address and when the flow began
 * and last sent. The OAuth session is gone by then, so this is the whole of
 * "where was I". `sessionStorage`, so it is this tab's and ends with it.
 */
export interface PendingCode {
  readonly email: string;
  readonly startedAt: number;
  readonly sentAt: number | null;
}

export function serialisePending(pending: PendingCode): string {
  return JSON.stringify(pending);
}

/** Reads the marker back; `null` for anything damaged, or older than a code can live. */
export function parsePending(raw: string | null, nowMs: number): PendingCode | null {
  if (raw === null) return null;
  try {
    const value: unknown = JSON.parse(raw);
    if (typeof value !== 'object' || value === null) return null;
    const { email, startedAt, sentAt } = value as Record<string, unknown>;
    if (typeof email !== 'string' || !email.includes('@')) return null;
    if (typeof startedAt !== 'number' || !Number.isFinite(startedAt)) return null;
    if (sentAt !== null && (typeof sentAt !== 'number' || !Number.isFinite(sentAt))) return null;
    if (nowMs - startedAt > PENDING_CODE_TTL_MS || startedAt > nowMs + 60_000) return null;
    return { email, startedAt, sentAt: sentAt as number | null };
  } catch {
    return null;
  }
}

/** The code step as a reload finds it: no new request, no notice. */
export function resumeAwaiting(pending: PendingCode): AwaitingCode {
  return { email: pending.email, sentAt: pending.sentAt, notice: null };
}

/** What the code step says when asking for a code did not simply succeed; `null` when it did. */
export function codeFailureKey(failure: CodeFailure | null): MessageKey | null {
  switch (failure) {
    case null:
      return null;
    case 'rate-limited':
      return 'auth.google.codeRateLimited';
    case 'network':
      return 'auth.error.network';
    case 'rejected':
      return 'auth.google.codeSendFailed';
  }
}
