import { ok, type AppError, type Result } from '@ott/kernel';
import { withinCoalesceWindow } from '@notification/domain/coalesce-window.js';
import type {
  EventStore,
  MessageNotification,
  NotificationRepository,
  ReactionNotificationUpsert,
} from '@notification/application/ports.js';

/** Hand-written in-memory fake — no mocking library, no I/O. */
export class FakeEventStore implements EventStore {
  private readonly claimed = new Set<string>();

  async claim(eventId: string, handler: string): Promise<Result<'claimed' | 'duplicate', AppError>> {
    const key = `${eventId}:${handler}`;
    if (this.claimed.has(key)) return ok('duplicate');
    this.claimed.add(key);
    return ok('claimed');
  }

  async has(eventId: string, handler: string): Promise<Result<boolean, AppError>> {
    return ok(this.claimed.has(`${eventId}:${handler}`));
  }

  /** Test helper: how many distinct (eventId, handler) pairs were ever claimed. */
  get size(): number {
    return this.claimed.size;
  }
}

interface ReactionRow {
  readonly id: string;
  readonly updatedAt: Date;
  readonly reactorId: string;
  readonly reaction: string;
}

export class FakeNotificationRepository implements NotificationRepository {
  readonly messageNotifications: MessageNotification[] = [];
  readonly reactionNotifications = new Map<string, ReactionRow>();

  async createMessageNotifications(
    notifications: readonly MessageNotification[],
  ): Promise<Result<void, AppError>> {
    this.messageNotifications.push(...notifications);
    return ok(undefined);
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
    input: ReactionNotificationUpsert,
    windowMs: number,
  ): Promise<Result<void, AppError>> {
    const key = `${input.recipientId}:${input.messageId}`;
    const existing = this.reactionNotifications.get(key);

    if (existing !== undefined && withinCoalesceWindow(existing.updatedAt, input.now, windowMs)) {
      this.reactionNotifications.set(key, {
        id: existing.id,
        updatedAt: input.now,
        reactorId: input.reactorId,
        reaction: input.reaction,
      });
      return ok(undefined);
    }

    this.reactionNotifications.set(key, {
      id: input.id,
      updatedAt: input.now,
      reactorId: input.reactorId,
      reaction: input.reaction,
    });
    return ok(undefined);
  }
}
