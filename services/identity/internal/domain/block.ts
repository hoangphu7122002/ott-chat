import { appError, ErrorCode, type AppError } from '@ott/kernel';

/**
 * "`blocker` has blocked `blocked`" (D-120). Directed; soft-deleted on unblock
 * and revived on a re-block (NFR-10). `chat` reads the same table to refuse
 * direct conversations (D-06 read, D-120).
 */
export interface Block {
  readonly blockerId: string;
  readonly blockedId: string;
  readonly createdAt: Date;
}

/** The `detail.reason` a block refusal carries — the same literal in `chat`'s `domain/block.ts`. */
export const BLOCKED_REASON = 'BLOCKED';

/**
 * The one refusal a block produces: 403 FORBIDDEN with `detail.reason:
 * 'BLOCKED'`, and the same message whichever side did the blocking, so probing
 * tells nobody that they were the one blocked (D-120).
 */
export const blockedError = (): AppError =>
  appError(ErrorCode.Forbidden, 'not available between these users', { reason: BLOCKED_REASON });
