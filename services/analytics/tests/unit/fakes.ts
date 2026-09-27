import { ok, type AppError, type Result } from '@ott/kernel';
import type { ChatEvent } from '@chat/contract/events/chat-event.js';
import { dayOf } from '@analytics/domain/day.js';
import { contentCountColumnFor, type ContentCountColumn } from '@analytics/domain/message-kind.js';
import type { DailyCount, StatisticsRange } from '@analytics/domain/daily-series.js';
import type {
  AnalyticsWriter,
  ContentKindCount,
  ReactionCount,
  StatisticsReader,
  TopGroup,
} from '@analytics/application/ports.js';

interface UserActivityRow extends Record<ContentCountColumn, number> {
  messagesSent: number;
  reactionsGiven: number;
}

const emptyRow = (): UserActivityRow => ({
  messagesSent: 0,
  reactionsGiven: 0,
  textCount: 0,
  imageCount: 0,
  videoCount: 0,
  documentCount: 0,
});

/**
 * Hand-written in-memory fake modelling the real contract: `apply` claims a
 * `(eventId, handler)` pair and performs every increment the event implies as
 * one atomic step — a replay claims nothing and touches no counter (FR-6.7).
 */
export class FakeAnalyticsWriter implements AnalyticsWriter {
  private readonly claimed = new Set<string>();
  readonly userActivity = new Map<string, UserActivityRow>();
  readonly reactionCounts = new Map<string, number>();

  async apply(event: ChatEvent): Promise<Result<'applied' | 'duplicate', AppError>> {
    const key = `${event.eventId}:analytics`;
    if (this.claimed.has(key)) return ok('duplicate');
    this.claimed.add(key);

    const day = dayOf(event.occurredAt);

    if (event.type === 'MessageSent') {
      const column = contentCountColumnFor(event.kind);
      const row = this.userActivity.get(this.userKey(day, event.senderId)) ?? emptyRow();
      row.messagesSent += 1;
      row[column] += 1;
      this.userActivity.set(this.userKey(day, event.senderId), row);
    } else {
      const row = this.userActivity.get(this.userKey(day, event.reactorId)) ?? emptyRow();
      row.reactionsGiven += 1;
      this.userActivity.set(this.userKey(day, event.reactorId), row);

      const reactionKey = `${day}:${event.reaction}`;
      this.reactionCounts.set(reactionKey, (this.reactionCounts.get(reactionKey) ?? 0) + 1);
    }

    return ok('applied');
  }

  private userKey(day: string, userId: string): string {
    return `${day}:${userId}`;
  }
}

/**
 * A hand-written fake for the whole `StatisticsReader` interface (ports.ts).
 * Only `topGroups` (FR-6.4, ticket #59) does anything a test would assert on
 * — the other five belong to #58 and #60, which have not implemented them
 * yet, so they answer an empty series/distribution, never called by any
 * handler this ticket owns.
 */
export class FakeStatisticsReader implements StatisticsReader {
  groups: readonly TopGroup[] = [];
  lastTopGroupsCall: { range: StatisticsRange; limit: number } | undefined;

  async messagesPerDay(): Promise<Result<readonly DailyCount[], AppError>> {
    return ok([]);
  }

  async dailyActiveUsers(): Promise<Result<readonly DailyCount[], AppError>> {
    return ok([]);
  }

  async byKind(): Promise<Result<readonly ContentKindCount[], AppError>> {
    return ok([]);
  }

  async reactionCounts(): Promise<Result<readonly ReactionCount[], AppError>> {
    return ok([]);
  }

  async registrationsPerDay(): Promise<Result<readonly DailyCount[], AppError>> {
    return ok([]);
  }

  async topGroups(range: StatisticsRange, limit: number): Promise<Result<readonly TopGroup[], AppError>> {
    this.lastTopGroupsCall = { range, limit };
    return ok(this.groups);
  }
}
