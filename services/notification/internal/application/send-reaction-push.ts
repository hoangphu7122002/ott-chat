import type { AppError, Result } from '@ott/kernel';
import type { ReactionAddedEvent } from '@chat/contract/events/reaction-added.js';
import { buildReactionPush } from '@notification/domain/push-message.js';
import { deliverPush, type DeliverPushPorts } from './deliver-push.js';

/**
 * FR-8.2, FR-8.7, D-193 — the phone-notification channel of `ReactionAdded`, beside the in-app
 * record (`handleReactionAdded`). Chat decides who may be told (`pushAudienceIds`: the message's
 * owner, unless they reacted themselves, have left, muted the conversation or are blocked with the
 * reactor); this adds the person's own switch, which is **off by default** — a reaction is the lowest
 * value notification there is, and the person opts in from Settings. An event from before D-193 has no
 * audience and sends nothing.
 */
export async function sendReactionPush(
  ports: DeliverPushPorts,
  event: ReactionAddedEvent,
): Promise<Result<void, AppError>> {
  const audience = (event.pushAudienceIds ?? []).filter(
    (id) => id === event.recipientId && id !== event.reactorId,
  );
  return deliverPush(
    ports,
    event.eventId,
    audience.map((userId) => ({
      userId,
      choices: [
        {
          type: 'reaction',
          build: () =>
            buildReactionPush({
              reactorName: event.reactorName,
              reaction: event.reaction,
              conversationId: event.conversationId,
              messageId: event.messageId,
            }),
        },
      ],
    })),
  );
}
