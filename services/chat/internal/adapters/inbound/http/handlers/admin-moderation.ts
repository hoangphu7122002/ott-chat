import { z } from 'zod';
import { err, invalid, ok, ErrorCode, type AppError, type Result } from '@ott/kernel';
import {
  authenticateAdmin,
  errorResponse,
  okResponse,
  parseWith,
  statusForError,
  type HttpRequest,
  type HttpResponse,
} from '@ott/platform/http';
import type { ModerationCursor } from '@chat/application/ports.js';
import { reviewModeration } from '@chat/application/review-moderation.js';
import { parseReviewVerdict } from '@chat/domain/moderation-review.js';
import type {
  ModerationEntryDto,
  ModerationPageDto,
  ModerationReviewDto,
  ModerationReviewResultDto,
} from '@chat/contract/api/admin.js';
import { parseModerationReviewBody } from '@chat/adapters/inbound/http/translate/request.js';
import { requireParam } from '@chat/adapters/inbound/http/handlers.js';
import type { ChatDeps } from '@chat/adapters/inbound/http/types.js';

const pageQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(50),
  cursor: z.string().min(1).optional(),
});

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The wire form of a keyset position: opaque base64url of `{ t, i }` JSON. Callers never build one. */
const encodeCursor = (cursor: ModerationCursor): string =>
  Buffer.from(JSON.stringify({ t: cursor.retractedAt, i: cursor.messageId }), 'utf8').toString('base64url');

const decodeCursor = (raw: string): Result<ModerationCursor, AppError> => {
  const bad = err(invalid('`cursor` is not valid'));
  try {
    const parsed: unknown = JSON.parse(Buffer.from(raw, 'base64url').toString('utf8'));
    if (typeof parsed !== 'object' || parsed === null) return bad;
    const { t, i } = parsed as { t?: unknown; i?: unknown };
    if (typeof t !== 'string' || Number.isNaN(Date.parse(t))) return bad;
    if (typeof i !== 'string' || !UUID.test(i)) return bad;
    return ok({ retractedAt: t, messageId: i });
  } catch {
    return bad;
  }
};

const iso = (value: string): string => new Date(value).toISOString();

/**
 * `GET /admin/moderation?limit=&cursor=` (D-126, ticket S4). Admin only,
 * through `authenticateAdmin`; answers `ModerationPageDto`, the newest
 * moderation retraction first. `limit` is 1–100 (default 50); `cursor` is the
 * opaque `nextCursor` of the previous page.
 */
export async function getAdminModeration(deps: ChatDeps, request: HttpRequest): Promise<HttpResponse> {
  const caller = await authenticateAdmin(request, deps.verifyAccessToken, deps.isAdmin);
  if (!caller.ok) return errorResponse(caller.error);

  const { moderationLog } = deps;
  if (moderationLog === undefined) {
    return {
      status: statusForError(ErrorCode.Internal),
      body: { error: { code: ErrorCode.Internal, message: 'moderation log not configured' } },
    };
  }

  const page = parseWith(pageQuerySchema, request.query);
  if (!page.ok) return errorResponse(page.error);

  let cursor: ModerationCursor | null = null;
  if (page.value.cursor !== undefined) {
    const decoded = decodeCursor(page.value.cursor);
    if (!decoded.ok) return errorResponse(decoded.error);
    cursor = decoded.value;
  }

  const result = await moderationLog.list(page.value.limit, cursor);
  if (!result.ok) return errorResponse(result.error);

  const dto: ModerationPageDto = {
    items: result.value.items.map((entry): ModerationEntryDto => ({
      ...entry,
      sentAt: iso(entry.sentAt),
      retractedAt: iso(entry.retractedAt),
      review:
        entry.review === null
          ? null
          : ({ ...entry.review, decidedAt: iso(entry.review.decidedAt) } satisfies ModerationReviewDto),
    })),
    nextCursor: result.value.next === null ? null : encodeCursor(result.value.next),
  };
  return okResponse(dto);
}

/**
 * `PUT /admin/moderation/:messageId/review` (FR-7.3, D-152). Admin only,
 * through `authenticateAdmin`; body `{ decision, reason? }`; answers
 * `ModerationReviewResultDto`. Shape here, rules in `domain/moderation-review.ts`,
 * the effect (and the audit row) in `reviewModeration`.
 */
export async function putModerationReview(deps: ChatDeps, request: HttpRequest): Promise<HttpResponse> {
  const caller = await authenticateAdmin(request, deps.verifyAccessToken, deps.isAdmin);
  if (!caller.ok) return errorResponse(caller.error);

  const { moderationReviews } = deps;
  if (moderationReviews === undefined) {
    return {
      status: statusForError(ErrorCode.Internal),
      body: { error: { code: ErrorCode.Internal, message: 'moderation review not configured' } },
    };
  }

  const messageId = requireParam(request, 'messageId');
  if (!messageId.ok) return errorResponse(messageId.error);
  if (!UUID.test(messageId.value)) return errorResponse(invalid('`messageId` is not valid'));

  const body = parseModerationReviewBody(request.body);
  if (!body.ok) return errorResponse(body.error);
  const verdict = parseReviewVerdict(body.value.decision, body.value.reason);
  if (!verdict.ok) return errorResponse(verdict.error);

  const result = await reviewModeration(
    { messages: deps.messages, reviews: moderationReviews, clock: deps.clock },
    { messageId: messageId.value, reviewerId: caller.value.userId, verdict: verdict.value },
  );
  if (!result.ok) return errorResponse(result.error);

  const { verdict: decided } = result.value;
  const dto: ModerationReviewResultDto = {
    messageId: result.value.messageId,
    review:
      decided.decision === 'pending'
        ? null
        : {
            decision: decided.decision,
            reason: decided.decision === 'rejected' ? decided.reason : null,
            reviewerId: result.value.reviewerId,
            decidedAt: result.value.decidedAt.toISOString(),
            restored: result.value.restored,
          },
  };
  return okResponse(dto);
}
