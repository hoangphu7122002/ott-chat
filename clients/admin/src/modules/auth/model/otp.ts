/**
 * The emailed one-time code (FR-1.2), for the admin sign-in. Pure.
 *
 * Copied from `clients/web/src/modules/auth/model/rules.ts` (the admin app
 * never imports from clients/web); the numbers must match what Supabase sends:
 * a six-digit code (Authentication > Email OTP length, docs/ops/auth-providers.md)
 * and a 60 s window between two codes for the same address.
 */
export const OTP_CODE_LENGTH = 6;

/** Seconds before a new code may be requested (Supabase's same-user window). */
export const OTP_RESEND_COOLDOWN_SECONDS = 60;

const OTP_PATTERN = /^\d{6}$/;

export function isValidOtpCode(input: string): boolean {
  return OTP_PATTERN.test(input.trim());
}

/**
 * What the code field keeps of whatever was typed, pasted or autofilled: digits
 * only, at most six. `"123 456"` and `"code: 123456"` both become `"123456"`
 * (WCAG 3.3.8: a pasted code must work).
 */
export function sanitiseOtpInput(input: string): string {
  return input.replace(/\D/g, '').slice(0, OTP_CODE_LENGTH);
}

/** Whole seconds still to wait before "send a new code" works again; `0` when it may be used. */
export function resendSecondsLeft(
  sentAtMs: number,
  nowMs: number,
  cooldownSeconds: number = OTP_RESEND_COOLDOWN_SECONDS,
): number {
  const left = Math.ceil((sentAtMs + cooldownSeconds * 1000 - nowMs) / 1000);
  return Math.min(cooldownSeconds, Math.max(0, left));
}

/** `42` → `"0:42"`, `75` → `"1:15"`. */
export function formatCountdown(totalSeconds: number): string {
  const seconds = Math.max(0, Math.floor(totalSeconds));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}

/** `an@example.com` → `a***@example.com`: says where the code went without printing the whole address. */
export function maskEmail(email: string): string {
  const at = email.lastIndexOf('@');
  if (at < 1) return email;
  return `${email.slice(0, 1)}***${email.slice(at)}`;
}
