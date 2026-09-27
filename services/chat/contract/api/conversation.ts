/** What crosses the wire — never the domain shape itself (rule: hand-written client types). */
export interface ConversationDto {
  readonly id: string;
  readonly kind: 'direct' | 'group';
  /** `null` for a direct conversation — it has no name (GLOSSARY.md "Direct conversation"). */
  readonly name: string | null;
  /** FR-2.6. `null` when the group has none, and always for a direct conversation. */
  readonly avatarUrl: string | null;
  /** `null` for a direct conversation — it has no owner. */
  readonly ownerId: string | null;
  readonly createdAt: string;
  /**
   * FR-8.1 — how many messages from others the *caller* has not read yet. Per
   * reader, so it is only on the list the caller asked for, and exact the
   * moment a message is stored (D-41). `0` wherever this is not a list read.
   */
  readonly unreadCount: number;
  /**
   * A direct conversation's other person, as the caller sees it — what the
   * list labels it with (UC-01). `null` for a group. `peerDisplayName` is
   * their current name (FR-1.3), `null` when it could not be read.
   */
  readonly peerUserId: string | null;
  readonly peerDisplayName: string | null;
}

/**
 * `POST /api/v1/conversations` — opens a direct conversation with `userId`,
 * or creates a named group with `memberIds`. FR-2.1, FR-2.2.
 */
export type CreateConversationRequest =
  | { readonly kind: 'direct'; readonly userId: string }
  | { readonly kind: 'group'; readonly name: string; readonly memberIds: readonly string[] };

/**
 * `PATCH /api/v1/conversations/:id` — owner only (FR-2.6). Rename, change the
 * avatar, or both; at least one field. `avatarUrl: null` clears it.
 */
export interface UpdateGroupRequest {
  readonly name?: string | undefined;
  readonly avatarUrl?: string | null | undefined;
}

/** `POST /api/v1/conversations/:id/owner` — current owner only (FR-2.5). */
export interface TransferOwnershipRequest {
  readonly userId: string;
}
