import { and, eq, isNull } from 'drizzle-orm';
import { err, ok, type AppError, type Result } from '@ott/kernel';
import { toAppError, type Database } from '@ott/platform/postgres';
import type { MediaDto, MessageDto } from '@chat/contract/api/message.js';
import type { MessageRepository } from '@realtime/application/ports.js';
import { chatMessages } from './external-tables.js';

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
 * `media_key`/`media_meta` → `MediaDto`, gated the same way chat's own
 * `translate/message-dto.ts` gates it: a retracted message carries no media
 * (FR-5.6, FR-7.2, D-116) — the socket push must not leak it any more than
 * the history read does. `deletedAt` is a different, already-handled case
 * (the row is excluded from the query below entirely); `retractedAt` is a
 * live row that must still be found, just without its attachment.
 */
const toMedia = (row: typeof chatMessages.$inferSelect): MediaDto | undefined => {
  if (row.retractedAt !== null) return undefined;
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
 * A retracted row (`retracted_at` set, `deleted_at` still null) is a
 * different case — it stays findable, only its media is withheld (`toMedia`).
 */
export const createMessageRepository = (db: Database): MessageRepository => ({
  async findById(messageId: string): Promise<Result<MessageDto | null, AppError>> {
    try {
      const rows = await db
        .select()
        .from(chatMessages)
        .where(and(eq(chatMessages.id, messageId), isNull(chatMessages.deletedAt)))
        .limit(1);

      const row = rows[0];
      if (row === undefined) return ok(null);

      const media = toMedia(row);

      return ok({
        id: row.id,
        conversationId: row.conversationId,
        senderId: row.senderId,
        // Cast, not re-validated: chat's own `send-message.ts` is the only
        // writer, and it only ever writes one of the four kinds its own
        // `domain/message-kind.ts` parses — same trust boundary
        // `notification`'s reads of this event union already rely on.
        kind: row.kind as MessageDto['kind'],
        body: row.body ?? '',
        clientMsgId: row.clientMsgId,
        seq: row.seq ?? 0,
        createdAt: row.createdAt,
        // Omitted entirely when there is none — `MessageDto.media` is
        // optional, and `exactOptionalPropertyTypes` means `media: undefined`
        // is not the same thing as leaving the key off.
        ...(media === undefined ? {} : { media }),
      });
    } catch (error) {
      return err(toAppError('findById', error));
    }
  },
});
