import { err, ok, type AppError, type Result } from '@ott/kernel';
import type { ChatEvent } from '@chat/contract/events/chat-event.js';
import { dayOf } from '@analytics/domain/day.js';
import type { DailyCount, StatisticsRange } from '@analytics/domain/daily-series.js';
import { contentCountColumnFor, type ContentCountColumn } from '@analytics/domain/message-kind.js';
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
 * Hand-written in-memory fake for `StatisticsReader` (T1). Each figure's
 * canned rows are set directly on the instance before a test calls the use
 * case under it — no query logic lives here, that is
 * `statistics-repository.ts`'s job, proven separately against a real
 * database (`tests/integration/statistics-repository.test.ts`). Setting
 * `error` makes every method fail, to prove a reader error propagates as a
 * `Result` failure rather than being swallowed.
 */
export class FakeStatisticsReader implements StatisticsReader {
  messagesPerDayRows: readonly DailyCount[] = [];
  dailyActiveUsersRows: readonly DailyCount[] = [];
  byKindRows: readonly ContentKindCount[] = [];
  reactionCountsRows: readonly ReactionCount[] = [];
  error: AppError | undefined;

  async messagesPerDay(): Promise<Result<readonly DailyCount[], AppError>> {
    return this.error === undefined ? ok(this.messagesPerDayRows) : err(this.error);
  }

  async dailyActiveUsers(): Promise<Result<readonly DailyCount[], AppError>> {
    return this.error === undefined ? ok(this.dailyActiveUsersRows) : err(this.error);
  }

  async byKind(): Promise<Result<readonly ContentKindCount[], AppError>> {
    return this.error === undefined ? ok(this.byKindRows) : err(this.error);
  }

  async reactionCounts(): Promise<Result<readonly ReactionCount[], AppError>> {
    return this.error === undefined ? ok(this.reactionCountsRows) : err(this.error);
  }

  /** Not this ticket's method (#59) — this fake is never exercised through it. */
  async topGroups(): Promise<Result<readonly TopGroup[], AppError>> {
    throw new Error('FakeStatisticsReader.topGroups is ticket #59, not exercised by T1');
  }

  /** Not this ticket's method (#60) — this fake is never exercised through it. */
  async registrationsPerDay(): Promise<Result<readonly DailyCount[], AppError>> {
    throw new Error('FakeStatisticsReader.registrationsPerDay is ticket #60, not exercised by T1');
  }
}
