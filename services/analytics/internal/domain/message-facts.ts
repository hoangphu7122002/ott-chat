import type { MessageKind } from './message-kind.js';

/**
 * Members who joined or left, as one system message tells it (D-150). Only the
 * counts: analytics keeps no history of who, just how many per day.
 */
export interface MembershipChange {
  readonly joined: number;
  readonly left: number;
}

/**
 * What analytics reads off a `MessageSent` beyond who sent which kind where —
 * extracted from `MessageSentEvent.message` at the SQS boundary, so the domain
 * never sees chat's `MessageDto`. Absent entirely on an event published before
 * the enricher existed (the event's `message` is optional), which reads as zeros.
 */
export interface MessageFacts {
  readonly isReply: boolean;
  readonly forwarded: boolean;
  /** Distinct users @mentioned by this message. */
  readonly mentionedUserIds: readonly string[];
  /** `media.sizeBytes`; 0 for a text message. */
  readonly mediaBytes: number;
  /** Set exactly when the message is a system message that changes who is in the group. */
  readonly membership: MembershipChange | null;
}

/**
 * Join/leave counts for a system event (D-121's vocabulary, repeated here as
 * strings: the domain does not import chat's contract). `group_created`
 * counts its founders — `memberCount`, the members at publish time, or just
 * the creator when the event carries no list. Anything else changes nobody.
 */
export const membershipChangeOf = (
  systemType: string,
  addedCount: number,
  memberCount: number | undefined,
): MembershipChange | null => {
  switch (systemType) {
    case 'group_created':
      return { joined: Math.max(1, memberCount ?? 1), left: 0 };
    case 'members_added':
      return addedCount > 0 ? { joined: addedCount, left: 0 } : null;
    // D-176 — one person joined through an invite link.
    case 'member_joined':
      return { joined: 1, left: 0 };
    case 'member_removed':
    case 'member_left':
      return { joined: 0, left: 1 };
    default:
      return null;
  }
};

/** Every counter one `daily_user_activity` upsert adds to; zero where the event did not touch it. */
export interface UserActivityIncrements {
  readonly messagesSent: number;
  readonly textCount: number;
  readonly imageCount: number;
  readonly videoCount: number;
  readonly documentCount: number;
  readonly audioCount: number;
  readonly pollCount: number;
  readonly reactionsGiven: number;
  readonly replyCount: number;
  readonly forwardCount: number;
  readonly mentionCount: number;
  readonly mediaBytes: number;
  /** UTC hour whose bucket gets the message; `null` for a reaction (hour buckets count messages sent). */
  readonly hour: number | null;
}

const ZERO: UserActivityIncrements = {
  messagesSent: 0,
  textCount: 0,
  imageCount: 0,
  videoCount: 0,
  documentCount: 0,
  audioCount: 0,
  pollCount: 0,
  reactionsGiven: 0,
  replyCount: 0,
  forwardCount: 0,
  mentionCount: 0,
  mediaBytes: 0,
  hour: null,
};

export const reactionIncrements = (): UserActivityIncrements => ({ ...ZERO, reactionsGiven: 1 });

/**
 * One content message's whole effect on its sender's day row. `mediaBytes` is
 * counted only for a media kind and only when it is a sane size, so a bad
 * `sizeBytes` can never push the running total negative or to NaN.
 */
export const messageIncrements = (
  kind: MessageKind,
  facts: MessageFacts | undefined,
  hour: number,
): UserActivityIncrements => {
  const bytes = facts?.mediaBytes ?? 0;
  return {
    ...ZERO,
    messagesSent: 1,
    textCount: kind === 'text' ? 1 : 0,
    imageCount: kind === 'image' ? 1 : 0,
    videoCount: kind === 'video' ? 1 : 0,
    documentCount: kind === 'document' ? 1 : 0,
    audioCount: kind === 'audio' ? 1 : 0,
    pollCount: kind === 'poll' ? 1 : 0,
    replyCount: facts?.isReply === true ? 1 : 0,
    forwardCount: facts?.forwarded === true ? 1 : 0,
    mentionCount: facts?.mentionedUserIds.length ?? 0,
    mediaBytes: kind !== 'text' && Number.isFinite(bytes) && bytes > 0 ? Math.trunc(bytes) : 0,
    hour,
  };
};

/** Who joined and who left between two member lists of one conversation. */
export const diffMembers = (
  current: readonly string[],
  next: readonly string[],
): { readonly added: readonly string[]; readonly removed: readonly string[] } => {
  const before = new Set(current);
  const after = new Set(next);
  return {
    added: [...after].filter((id) => !before.has(id)),
    removed: [...before].filter((id) => !after.has(id)),
  };
};
