import { err, ok, type AppError, type Result } from '@ott/kernel';
import { withinCoalesceWindow } from '@notification/domain/coalesce-window.js';
import type {
  ClaimedWrite,
  EventClaim,
  MessageNotification,
  NotificationRepository,
  ReactionNotificationUpsert,
} from '@notification/application/ports.js';

interface ReactionRow {
  readonly id: string;
  readonly updatedAt: Date;
  readonly reactorId: string;
  readonly reaction: string;
}

/**
 * Hand-written in-memory fake — no mocking library, no I/O.
 *
 * Mirrors the real adapter's contract (F1): every write claims its
 * `(eventId, handler)` first and reports `'duplicate'` without writing when it
 * was claimed before; a failing write (`failNextWrite`) leaves no claim behind,
 * as the real transaction's rollback does.
 */
export class FakeNotificationRepository implements NotificationRepository {
  readonly messageNotifications: MessageNotification[] = [];
  readonly reactionNotifications = new Map<string, ReactionRow>();
  private readonly claimed = new Set<string>();
  /** Test hook: the next write fails with this error, and claims nothing. */
  failNextWrite: AppError | undefined;

  /** Test helper: how many distinct (eventId, handler) pairs were ever claimed. */
  get claimedCount(): number {
    return this.claimed.size;
  }

  /** Test helper: whether this exact (eventId, handler) pair was claimed. */
  hasClaimed(eventId: string, handler: string): boolean {
    return this.claimed.has(`${eventId}:${handler}`);
  }

  private claim(claim: EventClaim): Result<'claimed' | 'duplicate', AppError> {
    if (this.failNextWrite !== undefined) {
      const error = this.failNextWrite;
      this.failNextWrite = undefined;
      return err(error);
    }
    const key = `${claim.eventId}:${claim.handler}`;
    if (this.claimed.has(key)) return ok('duplicate');
    this.claimed.add(key);
    return ok('claimed');
  }

  async createMessageNotifications(
    claim: EventClaim,
    notifications: readonly MessageNotification[],
  ): Promise<Result<ClaimedWrite, AppError>> {
    const claimed = this.claim(claim);
    if (!claimed.ok) return claimed;
    if (claimed.value === 'duplicate') return ok('duplicate');
    this.messageNotifications.push(...notifications);
    return ok('applied');
  }

  /**
   * A single-threaded stand-in for the real adapter's transaction + advisory
   * lock: this fake never runs two calls concurrently against the same
   * in-memory map, so the read-decide-write here is trivially atomic. It
   * still uses the same domain predicate the real adapter does, so a test
   * against this fake and a test against real Postgres agree on *when* to
   * coalesce — only the mechanism that makes it safe under concurrency
   * differs, and that mechanism is proven separately, against Postgres.
   */
  async upsertReactionNotification(
    claim: EventClaim,
    input: ReactionNotificationUpsert,
    windowMs: number,
  ): Promise<Result<ClaimedWrite, AppError>> {
    const claimed = this.claim(claim);
    if (!claimed.ok) return claimed;
    if (claimed.value === 'duplicate') return ok('duplicate');
    const key = `${input.recipientId}:${input.messageId}`;
    const existing = this.reactionNotifications.get(key);

    if (existing !== undefined && withinCoalesceWindow(existing.updatedAt, input.now, windowMs)) {
      this.reactionNotifications.set(key, {
        id: existing.id,
        updatedAt: input.now,
        reactorId: input.reactorId,
        reaction: input.reaction,
      });
      return ok('applied');
    }

    this.reactionNotifications.set(key, {
      id: input.id,
      updatedAt: input.now,
      reactorId: input.reactorId,
      reaction: input.reaction,
    });
    return ok('applied');
  }
}
