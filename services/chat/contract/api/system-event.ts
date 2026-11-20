import { isCallMedia, isCallOutcome, type CallMediaDto, type CallOutcomeDto } from './call.js';

/**
 * What happened to a group, told as a message in its own history (D-121) —
 * release #11, T0.
 *
 * A `kind: 'system'` message carries one of these instead of a body. Written
 * **in the same transaction** as the change it describes, so it takes a `seq`
 * like any message and reaches every device through the paths that already
 * exist — history, `/sync`, the socket fan-out, the client cache — with no new
 * event and no new endpoint. B1 adds `'system'` to `MessageKindDto` and a
 * `system?: SystemEventDto` field to `MessageDto`.
 *
 * `actorId` is who did it. Names are **not** stored: a client resolves ids to
 * current display names, the same way it does for senders (FR-1.3).
 */
export type SystemEventDto =
  | { readonly type: 'group_created'; readonly actorId: string; readonly name: string }
  | { readonly type: 'members_added'; readonly actorId: string; readonly userIds: readonly string[] }
  | { readonly type: 'member_removed'; readonly actorId: string; readonly userId: string }
  | { readonly type: 'member_left'; readonly actorId: string }
  // F2, D-176 — someone joined through the group's invite link; `actorId` is the person who joined.
  | { readonly type: 'member_joined'; readonly actorId: string }
  | { readonly type: 'renamed'; readonly actorId: string; readonly name: string }
  | { readonly type: 'avatar_changed'; readonly actorId: string }
  | { readonly type: 'owner_transferred'; readonly actorId: string; readonly userId: string }
  | { readonly type: 'message_pinned'; readonly actorId: string; readonly messageId: string }
  | { readonly type: 'message_unpinned'; readonly actorId: string }
  // FR-14.2, D-153 — the call log. `actorId` is the **caller**. `durationSec` is 0 unless the call completed.
  | {
      readonly type: 'call_ended';
      readonly actorId: string;
      readonly callId: string;
      readonly media: CallMediaDto;
      readonly outcome: CallOutcomeDto;
      readonly durationSec: number;
    };

/**
 * QA-3 / QA-5 — one person a system line names, by their **current** display
 * name, resolved from `identity.profiles` at read time. Carried next to a
 * system event (`ConversationDto.lastMessageSystemPeople`,
 * `MessageDto.systemPeople`), never inside it: the event stores ids only.
 */
export interface SystemPersonDto {
  readonly id: string;
  readonly displayName: string;
}

/**
 * B1 — a stored `system` payload (`chat.messages.system_event`, `jsonb`) back
 * into the wire shape, or `null` for anything that is not one. Here, once,
 * because two readers need it and must not drift: chat's own store and
 * `realtime`'s socket push, which rebuilds `MessageDto` from the row (rule 4
 * keeps it out of chat's `internal/`). Shape-checked field by field, never
 * cast: a malformed row degrades to "no payload" rather than throwing.
 */
export const parseSystemEventDto = (value: unknown): SystemEventDto | null => {
  if (typeof value !== 'object' || value === null) return null;
  const record = value as Record<string, unknown>;
  const { type, actorId } = record;
  if (typeof actorId !== 'string') return null;
  const text = (key: string): string | null => {
    const field = record[key];
    return typeof field === 'string' ? field : null;
  };

  switch (type) {
    case 'group_created':
    case 'renamed': {
      const name = text('name');
      return name === null ? null : { type, actorId, name };
    }
    case 'members_added': {
      const { userIds } = record;
      if (!Array.isArray(userIds)) return null;
      const ids = userIds.filter((id): id is string => typeof id === 'string');
      return ids.length === userIds.length ? { type, actorId, userIds: ids } : null;
    }
    case 'member_removed':
    case 'owner_transferred': {
      const userId = text('userId');
      return userId === null ? null : { type, actorId, userId };
    }
    case 'message_pinned': {
      const messageId = text('messageId');
      return messageId === null ? null : { type, actorId, messageId };
    }
    case 'call_ended': {
      const callId = text('callId');
      const { media, outcome, durationSec } = record;
      if (callId === null || !isCallMedia(media) || !isCallOutcome(outcome)) return null;
      if (typeof durationSec !== 'number' || !Number.isFinite(durationSec) || durationSec < 0) return null;
      return { type, actorId, callId, media, outcome, durationSec };
    }
    case 'member_left':
    case 'member_joined':
    case 'avatar_changed':
    case 'message_unpinned':
      return { type, actorId };
    default:
      return null;
  }
};
