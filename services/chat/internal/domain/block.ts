import { appError, ErrorCode, type AppError } from '@ott/kernel';

/**
 * The `detail.reason` a block refusal carries — `identity` publishes it as
 * `BLOCKED_REASON` in its contract (D-120). A test holds the two equal; this
 * domain may not import another service's contract.
 */
export const BLOCKED_REASON = 'BLOCKED';

/**
 * D-120: a direct conversation between two users where either has blocked
 * the other cannot be opened or written in. 403 FORBIDDEN,
 * `detail.reason: 'BLOCKED'`, and the same message identity uses — whichever
 * side did the blocking, so probing tells nobody they were the one blocked.
 */
export const blockedError = (): AppError =>
  appError(ErrorCode.Forbidden, 'not available between these users', { reason: BLOCKED_REASON });
