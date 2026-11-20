import { ok, type AppError, type Result } from '@ott/kernel';
import type { FriendQrRepository } from '@identity/application/ports.js';

/** In-memory friend QR store: one current token per user, rotation overwrites (the port's contract). */
export class FakeFriendQrRepository implements FriendQrRepository {
  readonly byUser = new Map<string, string>();

  async getOrCreate(userId: string, candidate: string): Promise<Result<string, AppError>> {
    const existing = this.byUser.get(userId);
    if (existing !== undefined) return ok(existing);
    this.byUser.set(userId, candidate);
    return ok(candidate);
  }

  async rotate(userId: string, token: string): Promise<Result<void, AppError>> {
    this.byUser.set(userId, token);
    return ok(undefined);
  }

  async findUserId(token: string): Promise<Result<string | null, AppError>> {
    for (const [userId, current] of this.byUser) if (current === token) return ok(userId);
    return ok(null);
  }
}
