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
  | { readonly type: 'renamed'; readonly actorId: string; readonly name: string }
  | { readonly type: 'avatar_changed'; readonly actorId: string }
  | { readonly type: 'owner_transferred'; readonly actorId: string; readonly userId: string };
