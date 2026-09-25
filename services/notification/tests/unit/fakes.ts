import { err, notFound, ok, type AppError, type Result } from '@ott/kernel';
import type {
  ConversationMembership,
  EventStore,
  MessageNotification,
  NewReactionNotification,
  NotificationRepository,
  ReactionNotificationRecord,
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

  /** Test helper: how many distinct (eventId, handler) pairs were ever claimed. */
  get size(): number {
    return this.claimed.size;
  }
}

/** Models "every member except a soft-deleted one" without a database. */
export class FakeConversationMembership implements ConversationMembership {
  constructor(private readonly membersByConversation: Map<string, string[]> = new Map()) {}

  async listActiveRecipients(
    conversationId: string,
    excludingUserId: string,
  ): Promise<Result<string[], AppError>> {
    const members = this.membersByConversation.get(conversationId) ?? [];
    return ok(members.filter((id) => id !== excludingUserId));
  }
}

export class FakeNotificationRepository implements NotificationRepository {
  readonly messageNotifications: MessageNotification[] = [];
  readonly reactionNotifications = new Map<
    string,
    ReactionNotificationRecord & { reactorId: string; reaction: string }
  >();

  async createMessageNotifications(
    notifications: readonly MessageNotification[],
  ): Promise<Result<void, AppError>> {
    this.messageNotifications.push(...notifications);
    return ok(undefined);
  }

  async findLatestReactionNotification(
    recipientId: string,
    messageId: string,
  ): Promise<Result<ReactionNotificationRecord | undefined, AppError>> {
    return ok(this.reactionNotifications.get(`${recipientId}:${messageId}`));
  }

  async createReactionNotification(input: NewReactionNotification): Promise<Result<void, AppError>> {
    this.reactionNotifications.set(`${input.recipientId}:${input.messageId}`, {
      id: input.id,
      updatedAt: input.now,
      reactorId: input.reactorId,
      reaction: input.reaction,
    });
    return ok(undefined);
  }

  async mergeReactionNotification(
    id: string,
    reactorId: string,
    reaction: string,
    now: Date,
  ): Promise<Result<void, AppError>> {
    for (const [key, record] of this.reactionNotifications) {
      if (record.id === id) {
        this.reactionNotifications.set(key, { id, updatedAt: now, reactorId, reaction });
        return ok(undefined);
      }
    }
    return err(notFound('reaction notification'));
  }
}
