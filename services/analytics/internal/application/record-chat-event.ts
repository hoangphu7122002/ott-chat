import type { ChatEvent } from '@chat/contract/events/chat-event.js';
import { err, ok, type AppError, type Result } from '@ott/kernel';
import { dayOf } from '@analytics/domain/day.js';
import { contentCountColumnFor } from '@analytics/domain/message-kind.js';
import { HANDLER, type AnalyticsRepository, type ProcessedEvents } from './ports.js';

export interface RecordChatEventPorts {
  readonly processedEvents: ProcessedEvents;
  readonly analytics: AnalyticsRepository;
}

/**
 * FR-6 intake: rolls one chat event into `analytics.daily_*`, exactly once
 * (FR-6.7). `claim` runs first — on a replay it returns `false` and this
 * returns `'duplicate'` without touching a single counter, which is the
 * difference between "idempotent" and merely "does not crash on a duplicate"
 * (an upsert that always adds would still double-count here).
 *
 * FR-6.6 (new registrations per day) is not handled here — it is a query over
 * `identity.profiles.created_at`, not an event.
 */
export const recordChatEvent = async (
  ports: RecordChatEventPorts,
  event: ChatEvent,
): Promise<Result<'applied' | 'duplicate', AppError>> => {
  const claimed = await ports.processedEvents.claim(event.eventId, HANDLER);
  if (!claimed.ok) return claimed;
  if (!claimed.value) return ok('duplicate');

  const day = dayOf(event.occurredAt);

  switch (event.type) {
    case 'MessageSent': {
      const column = contentCountColumnFor(event.kind);
      const result = await ports.analytics.incrementUserActivity(day, event.senderId, column);
      return result.ok ? ok('applied') : err(result.error);
    }
    case 'ReactionAdded': {
      const given = await ports.analytics.incrementReactionsGiven(day, event.reactorId);
      if (!given.ok) return err(given.error);
      const counted = await ports.analytics.incrementReactionCount(day, event.reaction);
      return counted.ok ? ok('applied') : err(counted.error);
    }
  }
};
