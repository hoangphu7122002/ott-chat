import { ok, type AppError, type Result } from '@ott/kernel';
import type { ChatEvent } from '@chat/contract/events/chat-event.js';
import { dayOf } from '@analytics/domain/day.js';
import { contentCountColumnFor, type ContentCountColumn } from '@analytics/domain/message-kind.js';
import type { AnalyticsWriter, StatisticsReader } from '@analytics/application/ports.js';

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
 * A `StatisticsReader` (release #8) with every method but `registrationsPerDay`
 * (ticket #60's own) wired to throw — a test that reaches one of the other
 * five is exercising #58/#59's not-yet-written work, not this ticket's, and
 * should fail loudly rather than silently return an empty result.
 */
export const fakeStatisticsReader = (
  registrationsPerDay: StatisticsReader['registrationsPerDay'],
): StatisticsReader => ({
  messagesPerDay: () => {
    throw new Error('not called — out of scope for ticket #60');
  },
  dailyActiveUsers: () => {
    throw new Error('not called — out of scope for ticket #60');
  },
  byKind: () => {
    throw new Error('not called — out of scope for ticket #60');
  },
  reactionCounts: () => {
    throw new Error('not called — out of scope for ticket #60');
  },
  topGroups: () => {
    throw new Error('not called — out of scope for ticket #60');
  },
  registrationsPerDay,
});
