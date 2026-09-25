import { ok, type AppError, type Result } from '@ott/kernel';
import type { ContentCountColumn } from '@analytics/domain/message-kind.js';
import type { AnalyticsRepository, ProcessedEvents } from '@analytics/application/ports.js';

/**
 * Hand-written in-memory fake modelling the real `(event_id, handler)`
 * primary key: `claim` returns `true` only the first time a pair is seen,
 * exactly like the Postgres `ON CONFLICT DO NOTHING` it stands in for.
 */
export class FakeProcessedEvents implements ProcessedEvents {
  private readonly seen = new Set<string>();

  async claim(eventId: string, handler: string): Promise<Result<boolean, AppError>> {
    const key = `${eventId}:${handler}`;
    if (this.seen.has(key)) return ok(false);
    this.seen.add(key);
    return ok(true);
  }
}

/** Hand-written in-memory fake — the "total" a unit test can read back directly. */
export class FakeAnalyticsRepository implements AnalyticsRepository {
  readonly userActivity = new Map<
    string,
    { messagesSent: number; reactionsGiven: number } & Record<ContentCountColumn, number>
  >();
  readonly reactionCounts = new Map<string, number>();

  private userKey(day: string, userId: string): string {
    return `${day}:${userId}`;
  }

  async incrementUserActivity(
    day: string,
    userId: string,
    column: ContentCountColumn,
  ): Promise<Result<void, AppError>> {
    const key = this.userKey(day, userId);
    const row = this.userActivity.get(key) ?? {
      messagesSent: 0,
      reactionsGiven: 0,
      textCount: 0,
      imageCount: 0,
      videoCount: 0,
      documentCount: 0,
    };
    row.messagesSent += 1;
    row[column] += 1;
    this.userActivity.set(key, row);
    return ok(undefined);
  }

  async incrementReactionsGiven(day: string, userId: string): Promise<Result<void, AppError>> {
    const key = this.userKey(day, userId);
    const row = this.userActivity.get(key) ?? {
      messagesSent: 0,
      reactionsGiven: 0,
      textCount: 0,
      imageCount: 0,
      videoCount: 0,
      documentCount: 0,
    };
    row.reactionsGiven += 1;
    this.userActivity.set(key, row);
    return ok(undefined);
  }

  async incrementReactionCount(day: string, reaction: string): Promise<Result<void, AppError>> {
    const key = `${day}:${reaction}`;
    this.reactionCounts.set(key, (this.reactionCounts.get(key) ?? 0) + 1);
    return ok(undefined);
  }
}
