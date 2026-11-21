/**
 * D-189 — who may be sent a phone notification for a message. Pure rule; the event
 * enricher only reads the facts. Lives in chat because mutes and blocks are chat's tables
 * (D-129): notification has its own database and cannot read them, so chat decides this
 * list and the event carries it, as `ReadAdvanced.memberIds` and `PresenceChanged.audienceIds`
 * do.
 *
 * A member is in the audience unless:
 * - they are the sender;
 * - they muted this conversation (FR-2.8, `muted_at` set) — mute silences the phone too, an
 *   @mention included (the in-app notification still records it);
 * - a block exists between them and the sender in either direction (D-120) — symmetric, like
 *   every block rule here.
 *
 * Whether the person has a socket open right now is **not** decided here: that is a fact about
 * the moment the notification is sent, read by the consumer (D-189).
 */
export interface PushAudienceFacts {
  readonly senderId: string;
  readonly members: readonly { readonly userId: string; readonly mutedAt: Date | string | null }[];
  /** Among the members: those with a live block with the sender, either direction. */
  readonly blockedWithSenderIds: ReadonlySet<string>;
}

export const pushAudience = (facts: PushAudienceFacts): string[] => {
  const seen = new Set<string>();
  const audience: string[] = [];
  for (const member of facts.members) {
    if (member.userId === facts.senderId) continue;
    if (member.mutedAt !== null) continue;
    if (facts.blockedWithSenderIds.has(member.userId)) continue;
    if (seen.has(member.userId)) continue;
    seen.add(member.userId);
    audience.push(member.userId);
  }
  return audience;
};
