import { err, notFound, ok, type AppError, type Result } from '@ott/kernel';
import type { Contact } from '@identity/domain/contact.js';
import type { Profile } from '@identity/domain/profile.js';
import type { ContactRepository, ProfileRepository } from '@identity/application/ports.js';

/** Hand-written in-memory fake — no mocking library, no I/O. */
export class FakeProfileRepository implements ProfileRepository {
  private readonly profiles = new Map<string, Profile>();

  constructor(seed: Profile[] = []) {
    for (const profile of seed) this.profiles.set(profile.id, profile);
  }

  async findById(id: string): Promise<Result<Profile, AppError>> {
    const profile = this.profiles.get(id);
    return profile === undefined ? notFoundResult() : ok(profile);
  }

  async findByEmailOrName(query: string, limit: number): Promise<Result<Profile[], AppError>> {
    const needle = query.trim().toLowerCase();
    const matches = [...this.profiles.values()].filter(
      (p) => p.email.value.includes(needle) || p.displayName.value.toLowerCase().includes(needle),
    );
    return ok(matches.slice(0, limit));
  }

  async updateDisplayName(id: string, name: Profile['displayName']): Promise<Result<void, AppError>> {
    const profile = this.profiles.get(id);
    if (profile === undefined) return notFoundResult();
    this.profiles.set(id, { ...profile, displayName: name });
    return ok(undefined);
  }
}

const notFoundResult = <T>(): Result<T, AppError> => err(notFound('profile'));

/** Hand-written in-memory fake modelling the add-is-idempotent contract. */
export class FakeContactRepository implements ContactRepository {
  private readonly contacts = new Map<string, Contact>();
  private readonly names: ReadonlyMap<string, string>;

  /**
   * `names` is what `identity.profiles` would answer for a contact id (T10).
   * The real `list` resolves it with a `leftJoin`, so an id with no profile row
   * reads back as `displayName: null` — which is what this fake does by
   * default, deliberately: the production edge case is the one a test should
   * have to opt out of, not into.
   */
  constructor(names: Readonly<Record<string, string>> = {}) {
    this.names = new Map(Object.entries(names));
  }

  private key(ownerId: string, contactId: string): string {
    return `${ownerId}:${contactId}`;
  }

  async add(ownerId: string, contactId: string, now: Date): Promise<Result<void, AppError>> {
    const key = this.key(ownerId, contactId);
    const existing = this.contacts.get(key);
    if (existing === undefined) {
      this.contacts.set(key, {
        ownerId,
        contactId,
        createdAt: now,
        deletedAt: null,
        displayName: this.names.get(contactId) ?? null,
      });
    } else if (existing.deletedAt !== null) {
      this.contacts.set(key, { ...existing, deletedAt: null });
    }
    return ok(undefined);
  }

  async remove(ownerId: string, contactId: string): Promise<Result<void, AppError>> {
    const key = this.key(ownerId, contactId);
    const existing = this.contacts.get(key);
    if (existing !== undefined && existing.deletedAt === null) {
      this.contacts.set(key, { ...existing, deletedAt: new Date() });
    }
    return ok(undefined);
  }

  async list(ownerId: string): Promise<Result<Contact[], AppError>> {
    // `isNull(contacts.deletedAt)` in the real query — a removed contact is
    // gone from the list, not returned with a tombstone for the caller to
    // check.
    return ok([...this.contacts.values()].filter((c) => c.ownerId === ownerId && c.deletedAt === null));
  }
}
