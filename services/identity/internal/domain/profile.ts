import type { Email } from './email.js';
import type { DisplayName } from './display-name.js';

export {
  PASSWORD_MIN_LENGTH,
  PASSWORD_MAX_LENGTH,
  OTP_CODE_LENGTH,
  checkPasswordStrength,
  createOtpCode,
  createPassword,
  isValidOtpCode,
  isValidPassword,
  type OtpCode,
  type Password,
  type PasswordViolation,
} from './password.js';

/**
 * A user's profile. Soft-deleted rather than removed (NFR-10): every read
 * path must check `deletedAt` before treating a profile as active.
 */
export interface Profile {
  readonly id: string;
  readonly email: Email;
  readonly displayName: DisplayName;
  readonly avatarUrl: string | null;
  /** D-167. The profile cover's public URL, or `null`. */
  readonly coverUrl: string | null;
  /** D-173. `false`: no Seen to or from this person (FR-3.9). Cursors are still recorded. */
  readonly showReadReceipts: boolean;
  /** D-173. `false`: reads as offline to others, and sees nobody else's presence (FR-3.9). */
  readonly showLastSeen: boolean;
  readonly deletedAt: Date | null;
}

export const isDeleted = (profile: Profile): boolean => profile.deletedAt !== null;
