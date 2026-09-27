import type { AppError, Clock, Result } from '@ott/kernel';
import type { Contact } from '@identity/domain/contact.js';
import type { AvatarUrl } from '@identity/domain/avatar-url.js';
import type { DisplayName } from '@identity/domain/display-name.js';
import type { Profile } from '@identity/domain/profile.js';

export type { Clock };

/** What a use case needs from wherever profiles are stored. */
export interface ProfileRepository {
  findById(id: string): Promise<Result<Profile, AppError>>;
  findByEmailOrName(query: string, limit: number): Promise<Result<Profile[], AppError>>;
  /** Every active profile among `ids`, in no particular order; an id with none is simply absent. */
  findByIds(ids: readonly string[]): Promise<Result<Profile[], AppError>>;
  updateDisplayName(id: string, name: DisplayName): Promise<Result<void, AppError>>;
  updateAvatar(id: string, avatar: AvatarUrl): Promise<Result<void, AppError>>;
}

/**
 * What a use case needs from wherever contacts are stored.
 * `add` is idempotent: adding the same (ownerId, contactId) pair twice
 * succeeds without creating a duplicate or reviving a soft-deleted edge as
 * an error.
 */
export interface ContactRepository {
  add(ownerId: string, contactId: string, now: Date): Promise<Result<void, AppError>>;
  remove(ownerId: string, contactId: string): Promise<Result<void, AppError>>;
  list(ownerId: string): Promise<Result<Contact[], AppError>>;
}
