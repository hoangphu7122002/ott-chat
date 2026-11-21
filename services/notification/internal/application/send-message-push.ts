import type { AppError, Result } from '@ott/kernel';
import type { MessageSentEvent } from '@chat/contract/events/message-sent.js';
import { buildGroupAddedPush, buildMessagePush } from '@notification/domain/push-message.js';
import type { PushPreferences } from '@notification/domain/push-preferences.js';
import { deliverPush, type DeliverPushPorts, type PushIntent } from './deliver-push.js';

/** Kept under its old name: the push channel of `MessageSent` is what this module was and still is. */
export type SendMessagePushPorts = DeliverPushPorts;

/**
 * FR-8.5, FR-8.6, FR-8.7, D-189, D-191, D-193 — the phone-notification channel of `MessageSent`. It
 * runs beside `handleMessageSent` (the in-app record), not inside it, under its own
 * `(eventId, PUSH_HANDLER_NAME)` key; `deliverPush` is the pipeline (presence, preferences, devices,
 * has → send → claim).
 *
 * Two shapes of event:
 *
 * - **A message** (`pushAudienceIds`: chat's list of members who are not the sender, have not muted
 *   the conversation and have no block with the sender): each is told `message`. A member the message
 *   @mentions (`pushMentionIds`: chat's list, which also holds mentioned members who muted a *group*,
 *   because a mention outranks that mute) is told `mention`; if they switched mentions off but are
 *   also in the audience, they are told `message` instead. The body honours the recipient's
 *   hide-content preference.
 * - **A system message** (D-121: a group change written as a message): nobody is told about a rename
 *   or a removal, but the people a group change **added** (`pushGroupAddedIds`) are told
 *   `group_added`. Anything else is ignored, before any read.
 */
export async function sendMessagePush(
  ports: SendMessagePushPorts,
  event: MessageSentEvent,
): Promise<Result<void, AppError>> {
  if (event.kind === 'system') {
    const added = [...new Set(event.pushGroupAddedIds ?? [])].filter((id) => id !== event.senderId);
    const intents: PushIntent[] = added.map((userId) => ({
      userId,
      choices: [
        {
          type: 'social',
          build: () =>
            buildGroupAddedPush({
              actorName: event.senderName,
              groupName: event.conversationName,
              conversationId: event.conversationId,
            }),
        },
      ],
    }));
    return deliverPush(ports, event.eventId, intents);
  }
  const audience = new Set(event.pushAudienceIds ?? []);
  const mentioned = new Set(event.pushMentionIds ?? []);

  const intents: PushIntent[] = [...new Set([...audience, ...mentioned])]
    .filter((id) => id !== event.senderId)
    .map((userId) => {
      const facts = (kind: 'message' | 'mention', hideContent: boolean) =>
        buildMessagePush({
          kind,
          senderName: event.senderName,
          preview: event.preview,
          conversationId: event.conversationId,
          messageId: event.messageId,
          showPreview: !hideContent,
        });
      return {
        userId,
        choices: [
          ...(mentioned.has(userId)
            ? [{ type: 'mention' as const, build: (p: PushPreferences) => facts('mention', p.hideContent) }]
            : []),
          ...(audience.has(userId)
            ? [{ type: 'message' as const, build: (p: PushPreferences) => facts('message', p.hideContent) }]
            : []),
        ],
      };
    });

  return deliverPush(ports, event.eventId, intents);
}
