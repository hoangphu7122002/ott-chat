/**
 * A group's invite link (F2, FR-2.12, D-176, GLOSSARY "Invite link").
 *
 * The link is `https://<web origin>/join/<token>` (`GROUP_INVITE_LINK_PATH` is the
 * shared path); building it is the client's, which knows its own origin. The
 * token is a secret — 192 bits, stored only as a hash — so **the server shows it
 * once**, in the reply that made it. Lose it and the owner regenerates.
 *
 * Owner only (a member who is not the owner: 403; anyone else: 404):
 *
 * - `POST /api/v1/conversations/:id/invite` `CreateGroupInviteRequest` (optional body) →
 *   201 `CreatedGroupInviteDto`. Makes the link, or **regenerates** it: the previous
 *   link stops working at once. Rate-limited (429 + `Retry-After`).
 * - `GET /api/v1/conversations/:id/invite` → 200 `GroupInviteStateDto`: the terms and
 *   use count of the current link, never its token; `invite: null` when there is none.
 * - `DELETE /api/v1/conversations/:id/invite` → 204. Revokes; idempotent; **nobody is
 *   removed** — people who joined stay members.
 *
 * Whoever holds the link, signed in:
 *
 * - `POST /api/v1/conversations/join/:token` → 200 `JoinGroupResponse`. Adds the caller
 *   as a member whose history starts now (FR-4.3). Already a member: 200 with
 *   `joined: false`, nothing counted. **One 404 for every link that cannot be
 *   used** — unknown, malformed, revoked, expired, used up, the group gone, or the
 *   owner has blocked the caller. Someone the owner removed: 403
 *   `{ detail: { reason: 'REMOVED_FROM_GROUP' } }`. Rate-limited, every attempt counted.
 */
export interface CreateGroupInviteRequest {
  /** 1 to 365; omitted = 7; `null` = never expires. */
  readonly expiresInDays?: number | null;
  /** 1 to 10 000; omitted or `null` = unlimited. */
  readonly maxUses?: number | null;
}

export interface GroupInviteDto {
  readonly createdAt: string;
  /** `null`: never expires. */
  readonly expiresAt: string | null;
  /** `null`: unlimited. */
  readonly maxUses: number | null;
  readonly useCount: number;
  /** `false` once the link has expired or been used up (a revoked link is not listed at all). */
  readonly usable: boolean;
}

/** Only ever returned by the call that created the link. */
export interface CreatedGroupInviteDto extends GroupInviteDto {
  readonly token: string;
}

export interface GroupInviteStateDto {
  readonly invite: GroupInviteDto | null;
}

export interface JoinGroupResponse {
  readonly conversationId: string;
  readonly joined: boolean;
}

/** The path segment before the token in the shared link: `https://<origin>/join/<token>`. */
export const GROUP_INVITE_LINK_PATH = '/join/';

/** `detail.reason` of the 403 for someone the owner removed. */
export const REMOVED_FROM_GROUP_REASON = 'REMOVED_FROM_GROUP';
