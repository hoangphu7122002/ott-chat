import { appError, err, ErrorCode, invalid, notFound, ok, type AppError, type Result } from '@ott/kernel';

/**
 * A group's invite link (F2, FR-2.12, D-176, GLOSSARY "Invite link"): a secret
 * token that adds whoever presents it to the group. A group has at most one
 * live link; making a new one retires the old.
 *
 * Standard library only, like every domain file. The token itself never appears
 * here: the store keeps its SHA-256, and the rules below only need the link's
 * terms and its state.
 */
export interface GroupInvite {
  readonly id: string;
  readonly conversationId: string;
  /** The owner who made it. */
  readonly createdBy: string;
  readonly createdAt: Date;
  /** `null`: the owner chose a link that never expires. */
  readonly expiresAt: Date | null;
  /** `null`: unlimited joins. */
  readonly maxUses: number | null;
  /** Joins that consumed the link. Someone already in the group does not consume it. */
  readonly useCount: number;
  readonly revokedAt: Date | null;
}

/** A link lasts a week unless the owner says otherwise. */
export const DEFAULT_INVITE_DAYS = 7;
/** The longest a link may be set to last; "never" is a separate, explicit choice. */
export const MAX_INVITE_DAYS = 365;
/** The most joins a link may allow; unlimited is `null`. */
export const MAX_INVITE_USES = 10_000;

const DAY_MS = 24 * 60 * 60 * 1000;

export interface InviteTerms {
  readonly expiresAt: Date | null;
  readonly maxUses: number | null;
}

/**
 * What the owner asked for, as raw input. `undefined` is "use the default"
 * (7 days, unlimited uses); `expiresInDays: null` is "never expires".
 */
export interface InviteTermsInput {
  readonly expiresInDays?: number | null | undefined;
  readonly maxUses?: number | null | undefined;
}

export const createInviteTerms = (input: InviteTermsInput, now: Date): Result<InviteTerms, AppError> => {
  const days = input.expiresInDays === undefined ? DEFAULT_INVITE_DAYS : input.expiresInDays;
  if (days !== null && (!Number.isInteger(days) || days < 1 || days > MAX_INVITE_DAYS)) {
    return err(invalid(`an invite lasts 1 to ${MAX_INVITE_DAYS} days, or never`));
  }
  const maxUses = input.maxUses ?? null;
  if (maxUses !== null && (!Number.isInteger(maxUses) || maxUses < 1 || maxUses > MAX_INVITE_USES)) {
    return err(invalid(`an invite allows 1 to ${MAX_INVITE_USES} joins, or any number`));
  }
  return ok({
    expiresAt: days === null ? null : new Date(now.getTime() + days * DAY_MS),
    maxUses,
  });
};

export type InviteState = 'active' | 'revoked' | 'expired' | 'exhausted';

/** Checked in this order: a revoked link reads revoked even if it has also expired. */
export const inviteState = (invite: GroupInvite, now: Date): InviteState => {
  if (invite.revokedAt !== null) return 'revoked';
  if (invite.expiresAt !== null && invite.expiresAt.getTime() <= now.getTime()) return 'expired';
  if (invite.maxUses !== null && invite.useCount >= invite.maxUses) return 'exhausted';
  return 'active';
};

/**
 * The one refusal for every link that cannot be used — never issued, wrong
 * shape, revoked, expired, used up, its group gone, or the person blocked by
 * the owner. **The same error for each**: telling them apart would let someone
 * probing tokens learn which ones were once real, and which groups exist.
 */
export const inviteUnusable = (): AppError => notFound('invite');

/** `detail.reason` of the refusal for someone the owner removed (D-176): they know, so they are told. */
export const REMOVED_FROM_GROUP_REASON = 'REMOVED_FROM_GROUP';

export const removedFromGroupError = (): AppError =>
  appError(ErrorCode.Forbidden, 'you were removed from this group; ask the owner to add you', {
    reason: REMOVED_FROM_GROUP_REASON,
  });
