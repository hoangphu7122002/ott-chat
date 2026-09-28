import { and, eq, isNull, sql } from 'drizzle-orm';
import { err, ok, type AppError, type Result } from '@ott/kernel';
import { toAppError, type Database } from '@ott/platform/postgres';
import type { MediaDto, MessageDto } from '@chat/contract/api/message.js';
import type { SystemPersonDto } from '@chat/contract/api/system-event.js';
import { parseSystemEventDto } from '@chat/contract/api/system-event.js';
import type { MessageRepository } from '@realtime/application/ports.js';
import { chatMessages, identityProfiles } from './external-tables.js';

/**
 * `media_meta` is `jsonb`, read back through `external-tables.ts`'s untyped
 * column as `unknown`. Shape-checked field by field rather than cast — same
 * reasoning as chat's own `rows.ts`'s `parseMediaMeta` (which this mirrors:
 * this service cannot import chat's `internal/`, rule 4) — so a row written
 * by something other than chat's own writer, or a column that is present but
 * malformed, degrades to "no media" instead of throwing.
 */
interface MediaMetaShape {
  readonly contentType: string;
  readonly sizeBytes: number;
  readonly filename?: string;
  readonly durationMs?: number;
  readonly posterKey?: string;
}

const parseMediaMeta = (value: unknown): MediaMetaShape | null => {
  if (typeof value !== 'object' || value === null) return null;
  const record = value as Record<string, unknown>;
  const { contentType, sizeBytes, filename, durationMs, posterKey } = record;
  if (typeof contentType !== 'string' || typeof sizeBytes !== 'number') return null;
  return {
    contentType,
    sizeBytes,
    ...(typeof filename === 'string' ? { filename } : {}),
    ...(typeof durationMs === 'number' ? { durationMs } : {}),
    ...(typeof posterKey === 'string' ? { posterKey } : {}),
  };
};

/**
 * `media_key`/`media_meta` → `MediaDto`. Never called for a retracted row
 * (the caller only reaches this when `retractedAt === null`) — kept as a
 * separate function anyway so "how to parse media" and "when media is
 * allowed to leave the server" stay two different questions.
 */
const toMedia = (row: typeof chatMessages.$inferSelect): MediaDto | undefined => {
  if (row.mediaKey === null) return undefined;
  const meta = parseMediaMeta(row.mediaMeta);
  if (meta === null) return undefined;
  return { key: row.mediaKey, ...meta };
};

/**
 * A cross-schema read of `chat.messages` (D-06) — the authoritative row,
 * because `MessageSentEvent` carries only a truncated `preview` (see
 * `application/ports.ts`'s `MessageRepository` docstring). A deleted row
 * (`deleted_at is not null`) reads back as `null`, the same as one that
 * never existed — nothing left to announce (chat's own `domain/message.ts`'s
 * `isDeleted`, mirrored here for the one column this service reads it from).
 *
 * A retracted row (`retracted_at` set, `deleted_at` still null) is a
 * different case — it stays findable, but neither its body nor its media may
 * leave the server (FR-5.6, FR-7.2, D-116), the same rule chat's own
 * `translate/message-dto.ts` enforces for the HTTP/history path. Release #6
 * T9 found this repository mirroring only the `deletedAt` half of that rule
 * and never the `retractedAt` half — a message retracted between publish and
 * this consumer running would have gone out over the socket with its
 * original body and no `retractedAt` marker, the same "correct at both ends,
 * dropped by the link between them" defect this release's audit named (D-68:
 * this file rebuilds `MessageDto` instead of importing chat's own
 * `toMessageDto`, so the two paths drift independently unless each is
 * checked by hand).
 */
/**
 * QA-5 — current names for every id a system event names, in the same
 * statement as the row: the same correlated subquery chat's own
 * `store/system-people.ts` embeds in history and `/sync`, **repeated** here
 * because this service may not import chat's `internal/` (rule 4). Keep the
 * two identical; `tests/integration/message-repository.test.ts` on both sides
 * pins the output.
 */
const systemPeopleSql = sql<unknown>`(
  select jsonb_agg(jsonb_build_object('id', p.id, 'displayName', p.display_name) order by p.id)
    from identity.profiles p
   where ${chatMessages.systemEvent} is not null
     and p.id = any (array(
       select ids.id::uuid
         from (
           select ${chatMessages.systemEvent} ->> 'actorId' as id
           union
           select ${chatMessages.systemEvent} ->> 'userId'
           union
           select jsonb_array_elements_text(
                    case when jsonb_typeof(${chatMessages.systemEvent} -> 'userIds') = 'array'
                         then ${chatMessages.systemEvent} -> 'userIds'
                         else '[]'::jsonb end)
         ) ids
        where ids.id ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
     ))
)`;

const parseSystemPeople = (value: unknown): SystemPersonDto[] => {
  if (!Array.isArray(value)) return [];
  return value.flatMap((entry: unknown) => {
    if (typeof entry !== 'object' || entry === null) return [];
    const { id, displayName } = entry as Record<string, unknown>;
    return typeof id === 'string' && typeof displayName === 'string' ? [{ id, displayName }] : [];
  });
};

export const createMessageRepository = (db: Database): MessageRepository => ({
  async findById(messageId: string): Promise<Result<MessageDto | null, AppError>> {
    try {
      const rows = await db
        .select({
          messages: chatMessages,
          senderDisplayName: identityProfiles.displayName,
          systemPeople: systemPeopleSql,
        })
        .from(chatMessages)
        // T13 — the sender's name, in the same statement, so the frame this
        // pushes carries the same `senderDisplayName` the HTTP route returns.
        // `left join`, never `inner`: with no foreign key (D-104) an id with
        // no profile row is possible, and it must read back as a message with
        // no name rather than as no message at all.
        .leftJoin(identityProfiles, eq(identityProfiles.id, chatMessages.senderId))
        .where(and(eq(chatMessages.id, messageId), isNull(chatMessages.deletedAt)))
        .limit(1);

      const joined = rows[0];
      if (joined === undefined) return ok(null);
      const row = joined.messages;

      const retracted = row.retractedAt !== null;
      const media = retracted ? undefined : toMedia(row);
      // D-121 — through chat's own contract parser, so the socket and the
      // HTTP history cannot read `system_event` two ways.
      const system = parseSystemEventDto(row.systemEvent);

      return ok({
        id: row.id,
        conversationId: row.conversationId,
        senderId: row.senderId,
        // `null` only when `identity.profiles` holds no row for the id — never
        // "deleted", and never dropped for a retracted message (chat's
        // `contract/api/message.ts` says why).
        senderDisplayName: joined.senderDisplayName,
        // Cast, not re-validated: chat's own `send-message.ts` is the only
        // writer, and it only ever writes one of the four kinds its own
        // `domain/message-kind.ts` parses — same trust boundary
        // `notification`'s reads of this event union already rely on.
        kind: row.kind as MessageDto['kind'],
        // Empty for a retracted message — the words the sender (or a
        // moderator) withdrew have no reason to leave the server, same as
        // chat's own boundary rule.
        body: retracted ? '' : (row.body ?? ''),
        clientMsgId: row.clientMsgId,
        seq: row.seq ?? 0,
        createdAt: row.createdAt,
        // Omitted entirely when there is none — `MessageDto.media`/`retractedAt`/
        // `retractedReason` are all optional, and `exactOptionalPropertyTypes`
        // means assigning `undefined` explicitly is not the same as leaving
        // the key off.
        ...(media === undefined ? {} : { media }),
        ...(system === null ? {} : { system, systemPeople: parseSystemPeople(joined.systemPeople) }),
        ...(row.retractedAt === null ? {} : { retractedAt: row.retractedAt }),
        ...(row.retractedReason === null || row.retractedReason === undefined
          ? {}
          : { retractedReason: row.retractedReason }),
      });
    } catch (error) {
      return err(toAppError('findById', error));
    }
  },
});
