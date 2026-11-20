import { err, invalid, ok, type AppError, type Result } from '@ott/kernel';

/**
 * What one member chose for one conversation in their own list (GLOSSARY.md
 * "Conversation preference"). Per member, never per conversation: my pin and
 * my mute change nothing for anyone else.
 *
 * Both are timestamps rather than booleans because the order of pins is part
 * of the answer — the newest pin sorts first — and `null` is the one spelling
 * of "off".
 */
export interface ConversationPreferences {
  readonly pinnedAt: Date | null;
  readonly mutedAt: Date | null;
  /** FR-2.11 — set only while the archive still holds: a newer message clears it (D-171). */
  readonly archivedAt: Date | null;
  /** FR-2.11 — marked unread by hand; cleared when the conversation is opened (D-171). */
  readonly markedUnreadAt: Date | null;
}

/**
 * How many conversations a member may pin. A business rule, so it is here and
 * not a CHECK (D-105): a list where everything is pinned has no pins. The wire
 * contract does not repeat the number; the 409 carries it.
 */
export const MAX_PINNED_CONVERSATIONS = 5;

/** A change request: absent means "leave as it is". At least one field must be present. */
export interface PreferenceChange {
  readonly pinned?: boolean | undefined;
  readonly muted?: boolean | undefined;
  readonly archived?: boolean | undefined;
  readonly markedUnread?: boolean | undefined;
}

export const parsePreferenceChange = (change: PreferenceChange): Result<PreferenceChange, AppError> =>
  change.pinned === undefined &&
  change.muted === undefined &&
  change.archived === undefined &&
  change.markedUnread === undefined
    ? err(invalid('say what to change: pinned, muted, archived or markedUnread'))
    : ok(change);
