import type { Email } from './email.js';
import type { DisplayName } from './display-name.js';

/**
 * A user's profile. Soft-deleted rather than removed (NFR-10): every read
 * path must check `deletedAt` before treating a profile as active.
 */
export interface Profile {
  readonly id: string;
  readonly email: Email;
  readonly displayName: DisplayName;
  readonly avatarUrl: string | null;
  readonly deletedAt: Date | null;
}

export const isDeleted = (profile: Profile): boolean => profile.deletedAt !== null;
