import type { MessageDto } from './message.js';

/**
 * Looking back through one conversation (D-123) — release #11, T0.
 *
 * Both routes read backwards by `seq` with a cursor, never an offset (FR-3.2),
 * and both respect the caller's `joinedAtSeq` floor exactly as history does
 * (FR-4.3): a member cannot find, by searching, what they cannot scroll to.
 */

/** `GET /api/v1/conversations/:id/media?kind=<kind>&before=<seq>&limit=<n>` — the shared-media panel. */
export type MediaGalleryKind = 'image' | 'video' | 'document';

export interface MediaGalleryPageDto {
  readonly items: readonly MessageDto[];
  readonly nextBeforeSeq: number | null;
}

/**
 * `GET /api/v1/conversations/:id/messages/search?q=<text>&before=<seq>&limit=<n>`.
 * Accent-insensitive: "tran" finds "Trần" (Vietnamese is the point). Retracted
 * messages never match, because their body is gone (FR-5.6).
 */
export interface MessageSearchPageDto {
  readonly items: readonly MessageDto[];
  readonly nextBeforeSeq: number | null;
}

/**
 * `GET /api/v1/conversations?commonWith=<userId>` — groups the caller and
 * `userId` are both current members of (the "groups in common" row of a
 * profile). Same `ConversationDto[]` shape as the plain list.
 */
export const COMMON_WITH_QUERY_PARAM = 'commonWith';
