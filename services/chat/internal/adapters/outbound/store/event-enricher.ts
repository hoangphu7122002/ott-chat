import { and, eq, inArray, isNull, or } from 'drizzle-orm';
import { err, ok } from '@ott/kernel';
import { toAppError, type Database } from '@ott/platform/postgres';
import type { EventEnricher } from '@chat/application/ports.js';
import { toMessageDto } from '@chat/adapters/translate/message-dto.js';
import { createFriendPresenceReader } from './friend-presence-reader.js';
import { readAudience } from '@chat/domain/receipt-privacy.js';
import {
  pushAudience,
  pushGroupAddedAudience,
  pushMentionAudience,
  pushReactionAudience,
} from '@chat/domain/push-audience.js';
import { toMessage } from './rows.js';
import {
  blocks,
  conversationMembers as members,
  conversations,
  messages,
  pollVotes,
  reactions,
  users,
} from './schema.js';
import { messageSystemPeopleSql } from './system-people.js';
import { NEWEST_MEMBER_FLOOR, replyPreviewOf } from './reply-preview.js';

/**
 * Adds to an event what its consumers need so that none of them reads chat's
 * tables (D-129): the message as the API shows it, the conversation's current
 * members, a message's reactions. `realtime` fans out from these and
 * `notification` addresses from them; before chat had its own database, each
 * of them queried `chat.*` for the same thing.
 *
 * Read after the use case's commit, in the publisher, so no use case has to
 * know which consumer needs what — they still publish the thin event.
 *
 * The message goes through `toMessageDto`, the HTTP routes' own translator, so
 * a socket frame and an API response cannot drift apart (realtime used to
 * rebuild the DTO by hand from the same columns).
 */

/** Among `candidateIds`: those with a live block with `personId`, in either direction (D-120). */
const blockedWith = async (
  db: Database,
  personId: string,
  candidateIds: readonly string[],
): Promise<Set<string>> => {
  if (candidateIds.length === 0) return new Set();
  const blockRows = await db
    .select({ blockerId: blocks.blockerId, blockedId: blocks.blockedId })
    .from(blocks)
    .where(
      and(
        isNull(blocks.deletedAt),
        or(
          and(eq(blocks.blockerId, personId), inArray(blocks.blockedId, [...candidateIds])),
          and(eq(blocks.blockedId, personId), inArray(blocks.blockerId, [...candidateIds])),
        ),
      ),
    );
  return new Set(blockRows.map((b) => (b.blockerId === personId ? b.blockedId : b.blockerId)));
};

const conversationHeader = async (
  db: Database,
  conversationId: string,
): Promise<{ kind: 'direct' | 'group'; name: string | null }> => {
  const [row] = await db
    .select({ kind: conversations.kind, name: conversations.name })
    .from(conversations)
    .where(eq(conversations.id, conversationId))
    .limit(1);
  return { kind: row?.kind === 'direct' ? 'direct' : 'group', name: row?.name ?? null };
};

export const createEventEnricher =
  (db: Database): EventEnricher =>
  async (event) => {
    try {
      // FR-3.10, D-181 — a presence change names no conversation: its audience is the person's
      // friends, after block and both-sides privacy (`friend-presence-reader.ts`). Read fresh,
      // not through the 60-second pull cache, so a block is honoured the moment it is announced.
      if (event.type === 'PresenceChanged') {
        const friends = await createFriendPresenceReader(db).eligibleFriendsOf(event.userId);
        if (!friends.ok) return friends;
        return ok({ ...event, audienceIds: friends.value });
      }

      const memberRows = await db
        .select({ userId: members.userId, mutedAt: members.mutedAt })
        .from(members)
        .where(and(eq(members.conversationId, event.conversationId), isNull(members.deletedAt)));
      const memberIds = memberRows.map((row) => row.userId);

      // `MessageEdited` and `MessageRetracted` are enriched exactly like `MessageSent`:
      // the same DTO and the same members (FR-5.12, BUG-009).
      if (
        event.type === 'MessageSent' ||
        event.type === 'MessageEdited' ||
        event.type === 'MessageRetracted'
      ) {
        const rows = await db
          .select({
            messages,
            senderDisplayName: users.displayName,
            systemPeople: messageSystemPeopleSql,
            replyPreview: replyPreviewOf(NEWEST_MEMBER_FLOOR),
          })
          .from(messages)
          .leftJoin(users, eq(users.id, messages.senderId))
          .where(and(eq(messages.id, event.messageId), isNull(messages.deletedAt)))
          .limit(1);
        const row = rows[0];
        // Gone by the time it is published: nothing to show, as realtime's own
        // read used to conclude. The event still goes out for the counters.
        if (row === undefined) return ok({ ...event, memberIds });
        const message = toMessageDto(
          toMessage(row.messages, row.senderDisplayName, row.systemPeople, row.replyPreview),
        );
        if (event.type === 'MessageSent' && event.kind !== 'system') {
          // D-189 — the phone-notification audience, from the mutes and blocks only chat can read.
          const blockedWithSenderIds = await blockedWith(db, event.senderId, memberIds);
          const mentioned = event.mentionedUserIds ?? [];
          // D-193 — a mention outranks the group's mute (not a 1:1's), so it has an audience of its own.
          const header = mentioned.length === 0 ? null : await conversationHeader(db, event.conversationId);
          const pushMentionIds =
            header === null
              ? []
              : pushMentionAudience({
                  senderId: event.senderId,
                  members: memberRows,
                  blockedWithSenderIds,
                  conversationKind: header.kind,
                  mentionedUserIds: mentioned,
                });
          return ok({
            ...event,
            message,
            memberIds,
            pushAudienceIds: pushAudience({
              senderId: event.senderId,
              members: memberRows,
              blockedWithSenderIds,
            }),
            ...(pushMentionIds.length === 0 ? {} : { pushMentionIds }),
            senderName: row.senderDisplayName,
          });
        }
        // D-193 — "you were added to a group": a `members_added` line, or a new group's founders.
        if (event.type === 'MessageSent' && message.system !== undefined) {
          const system = message.system;
          if (system.type === 'members_added' || system.type === 'group_created') {
            const blockedWithActorIds = await blockedWith(db, system.actorId, memberIds);
            const pushGroupAddedIds = pushGroupAddedAudience({
              actorId: system.actorId,
              namedUserIds: system.type === 'members_added' ? system.userIds : null,
              memberIds,
              blockedWithActorIds,
            });
            if (pushGroupAddedIds.length > 0) {
              const header = await conversationHeader(db, event.conversationId);
              return ok({
                ...event,
                message,
                memberIds,
                pushGroupAddedIds,
                conversationName: header.name,
                senderName: row.senderDisplayName,
              });
            }
          }
        }
        return ok({ ...event, message, memberIds });
      }

      // FR-5.17 — a poll change carries the poll (no tally) and every live vote after it; realtime
      // tallies per recipient with `tallyPoll`, so `mine` is each member's own.
      if (event.type === 'PollChanged') {
        const [row] = await db
          .select({
            messages,
            senderDisplayName: users.displayName,
            systemPeople: messageSystemPeopleSql,
            replyPreview: replyPreviewOf(NEWEST_MEMBER_FLOOR),
          })
          .from(messages)
          .leftJoin(users, eq(users.id, messages.senderId))
          .where(and(eq(messages.id, event.messageId), isNull(messages.deletedAt)))
          .limit(1);
        if (row === undefined) return ok({ ...event, memberIds });
        const votes = await db
          .select({ userId: pollVotes.voterId, optionId: pollVotes.optionId })
          .from(pollVotes)
          .where(and(eq(pollVotes.messageId, event.messageId), isNull(pollVotes.deletedAt)));
        const message = toMessageDto(
          toMessage(row.messages, row.senderDisplayName, row.systemPeople, row.replyPreview),
        );
        return ok({ ...event, message, votes, memberIds });
      }

      // A read position names no message and no reaction: members are all it needs.
      if (event.type === 'DeliveredAdvanced') {
        // Delivery is never hidden (D-173): everyone who can see Sent sees Delivered.
        return ok({ ...event, memberIds });
      }
      if (event.type === 'ReadAdvanced') {
        // FR-3.9, D-173 — the cursor was recorded; who is told about it is filtered
        // here, the one place that knows members and their flags together. `memberIds`
        // on this event is therefore the AUDIENCE, not the roster (see read-advanced.ts).
        const settings = await db
          .select({ userId: users.id, showReadReceipts: users.showReadReceipts })
          .from(users)
          .where(inArray(users.id, memberIds));
        const flags = new Map(settings.map((row) => [row.userId, row.showReadReceipts]));
        const audience = readAudience(
          event.readerId,
          memberIds.map((userId) => ({ userId, showReadReceipts: flags.get(userId) ?? true })),
        );
        return ok({ ...event, memberIds: audience });
      }

      const reactionRows = await db
        .select({ userId: reactions.userId, code: reactions.reaction })
        .from(reactions)
        .where(eq(reactions.messageId, event.messageId));
      if (event.type === 'ReactionAdded') {
        // D-193 — the reaction push goes to the message's owner alone, after their mute and any block.
        const blockedWithReactor = await blockedWith(db, event.reactorId, [event.recipientId]);
        const [reactor] = await db
          .select({ displayName: users.displayName })
          .from(users)
          .where(eq(users.id, event.reactorId))
          .limit(1);
        return ok({
          ...event,
          reactions: reactionRows,
          memberIds,
          pushAudienceIds: pushReactionAudience({
            reactorId: event.reactorId,
            recipientId: event.recipientId,
            recipient: memberRows.find((m) => m.userId === event.recipientId),
            blockedWithReactor: blockedWithReactor.has(event.recipientId),
          }),
          reactorName: reactor?.displayName ?? null,
        });
      }
      return ok({ ...event, reactions: reactionRows, memberIds });
    } catch (error) {
      return err(toAppError('enrichEvent', error));
    }
  };
