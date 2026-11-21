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

/**
 * D-193, FR-8.7 — who may be sent a phone notification **because the message @mentions them**.
 * A mention is addressed to one person, so it outranks the *group's* mute — the person chose to
 * silence the chatter, not to miss being asked something (WhatsApp does the same) — but never a
 * mute of a **1:1** conversation, where there is no chatter to separate it from, and never a block
 * with the sender. The sender is never in it, and a name that is not a current member is dropped
 * (it was a stale mention, or the person left).
 *
 * Not disjoint from `pushAudience`: a mentioned member who has not muted is in both. The consumer
 * decides which of the two a recipient gets, by their own preferences (a mention is `mention`, and a
 * person who switched that off but not `message` still hears about the message).
 */
export interface PushMentionFacts extends PushAudienceFacts {
  readonly conversationKind: 'direct' | 'group';
  readonly mentionedUserIds: readonly string[];
}

export const pushMentionAudience = (facts: PushMentionFacts): string[] => {
  const mentioned = new Set(facts.mentionedUserIds);
  const seen = new Set<string>();
  const audience: string[] = [];
  for (const member of facts.members) {
    if (!mentioned.has(member.userId)) continue;
    if (member.userId === facts.senderId) continue;
    if (facts.conversationKind === 'direct' && member.mutedAt !== null) continue;
    if (facts.blockedWithSenderIds.has(member.userId)) continue;
    if (seen.has(member.userId)) continue;
    seen.add(member.userId);
    audience.push(member.userId);
  }
  return audience;
};

/**
 * D-193, FR-8.7 — who is told "you were added to a group". The people a `members_added` system
 * message names, plus a new group's founders (`group_created` names only the group; the members
 * are everyone but its creator). Never the actor, never someone with a block with the actor, and
 * only current members. **Mute is not consulted**: a conversation you have just been put in cannot
 * have been muted, and a re-added member's old mute is stale.
 */
export const pushGroupAddedAudience = (facts: {
  readonly actorId: string;
  /** The ids the system event names; `null` for `group_created`, where it is every member. */
  readonly namedUserIds: readonly string[] | null;
  readonly memberIds: readonly string[];
  readonly blockedWithActorIds: ReadonlySet<string>;
}): string[] => {
  const members = new Set(facts.memberIds);
  const candidates = facts.namedUserIds ?? facts.memberIds;
  const seen = new Set<string>();
  const audience: string[] = [];
  for (const id of candidates) {
    if (id === facts.actorId || !members.has(id) || facts.blockedWithActorIds.has(id) || seen.has(id)) {
      continue;
    }
    seen.add(id);
    audience.push(id);
  }
  return audience;
};

/**
 * D-193, FR-8.7 — who is told "X reacted to your message": the message's owner only, and only when
 * they are not the reactor, have not muted the conversation and have no block with the reactor.
 */
export const pushReactionAudience = (facts: {
  readonly reactorId: string;
  readonly recipientId: string;
  /** The recipient's membership row, `undefined` when they are no longer a member. */
  readonly recipient: { readonly mutedAt: Date | string | null } | undefined;
  readonly blockedWithReactor: boolean;
}): string[] => {
  if (facts.recipientId === facts.reactorId) return [];
  if (facts.recipient === undefined || facts.recipient.mutedAt !== null) return [];
  if (facts.blockedWithReactor) return [];
  return [facts.recipientId];
};
