/**
 * What happened to a group, told as a message in its own history (D-121,
 * GLOSSARY.md "System message"). The domain's copy of
 * `contract/api/system-event.ts`'s `SystemEventDto`, field for field: the
 * domain may not import `contract/` (rule 1), and the two are kept identical
 * so the boundary maps one onto the other without a translation that could
 * drift. A change to either fails to compile at `adapters/translate/`.
 *
 * Ids only, never names: a client resolves them to current display names
 * (FR-1.3), so a rename after the fact shows everywhere.
 */
export type SystemEvent =
  | { readonly type: 'group_created'; readonly actorId: string; readonly name: string }
  | { readonly type: 'members_added'; readonly actorId: string; readonly userIds: readonly string[] }
  | { readonly type: 'member_removed'; readonly actorId: string; readonly userId: string }
  | { readonly type: 'member_left'; readonly actorId: string }
  // F2, D-176 — someone joined through the group's invite link; `actorId` is the person who joined.
  | { readonly type: 'member_joined'; readonly actorId: string }
  | { readonly type: 'renamed'; readonly actorId: string; readonly name: string }
  | { readonly type: 'avatar_changed'; readonly actorId: string }
  | { readonly type: 'owner_transferred'; readonly actorId: string; readonly userId: string }
  // Pin a message (chat extras). Any current member may pin or unpin — see `application/pin-message.ts`.
  | { readonly type: 'message_pinned'; readonly actorId: string; readonly messageId: string }
  | { readonly type: 'message_unpinned'; readonly actorId: string }
  // FR-14.2, D-153 — the call log; `actorId` is the caller, `durationSec` is 0 unless it completed.
  | {
      readonly type: 'call_ended';
      readonly actorId: string;
      readonly callId: string;
      readonly media: 'voice' | 'video';
      readonly outcome: 'completed' | 'missed' | 'declined';
      readonly durationSec: number;
    };

/** QA-3 / QA-5 — one person a system event names, by their **current** name, read at read time. */
export interface SystemPerson {
  readonly id: string;
  readonly displayName: string;
}
