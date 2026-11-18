import type {
  ModerationEntryDto,
  ModerationPageDto,
  ModerationReviewDto,
  ModerationReviewRequest,
  ModerationReviewResultDto,
} from '@chat/contract/api/admin';
import { apiCall, httpClient } from '@admin/api/httpClient';
import { chooseService, getFeatureFlags } from '@admin/configs/env.config';
import type { ApiResult } from '@admin/api/errors';
import { MOCK_ADMIN_USER_ID } from '@admin/modules/auth/services/adminService';

export interface ModerationQuery {
  readonly limit: number;
  readonly cursor?: string | undefined;
}

/** `/admin/moderation` (D-126, D-152): the messages moderation retracted, newest first, and the admin's review of each. */
export interface ModerationService {
  list(query: ModerationQuery): Promise<ApiResult<ModerationPageDto>>;
  /**
   * `PUT /admin/moderation/:messageId/review` (FR-7.3): idempotent; 400 for a
   * rejection without a reason; 404 for a message that is not a moderation
   * retraction. Only the reason `wrongRetraction` restores the message.
   */
  review(messageId: string, request: ModerationReviewRequest): Promise<ApiResult<ModerationReviewResultDto>>;
}

function createRealModerationService(): ModerationService {
  return {
    list: ({ limit, cursor }) =>
      apiCall(() =>
        httpClient.get<ModerationPageDto>('/admin/moderation', {
          params: { limit, ...(cursor === undefined ? {} : { cursor }) },
        }),
      ),
    review: (messageId, request) =>
      apiCall(() =>
        httpClient.put<ModerationReviewResultDto>(
          `/admin/moderation/${encodeURIComponent(messageId)}/review`,
          request,
        ),
      ),
  };
}

const LONG_TEXT =
  'You are all idiots and nobody wants you here. '.repeat(6) + 'Leave the group now or I will make you.';

export function seedModeration(now: Date = new Date()): ModerationEntryDto[] {
  const ago = (minutes: number) => new Date(now.getTime() - minutes * 60_000).toISOString();
  const entry = (
    index: number,
    senderName: string,
    conversationName: string | null,
    reason: string,
    body: string | null,
    minutesAgo: number,
  ): ModerationEntryDto => ({
    messageId: `mock-msg-${String(index).padStart(3, '0')}`,
    conversationId: `mock-conv-${index % 3}`,
    conversationName,
    senderId: `mock-user-${String(index % 8).padStart(3, '0')}`,
    senderName,
    body,
    reason,
    sentAt: ago(minutesAgo + 3),
    retractedAt: ago(minutesAgo),
    review: null,
  });
  const named = [
    entry(1, 'Nguyễn Văn An', 'Study group', 'Harassment', LONG_TEXT, 12),
    entry(2, 'Trần Thị Bình', null, 'Spam', 'Buy followers cheap!!! http://spam.example.test', 95),
    entry(3, 'Lê Hoàng Cường', 'Course project', 'Hate speech', 'Short abusive message.', 240),
    entry(4, 'Võ Thu Hà', null, 'Personal information', 'My number is 0900 000 000, call me', 1_500),
    entry(5, 'Đặng Quốc Huy', 'Weekend plans', 'Spam', null, 2_900),
  ];
  const filler = Array.from({ length: 30 }, (_, i) =>
    entry(
      6 + i,
      `Mock User ${6 + i}`,
      i % 2 === 0 ? 'Study group' : null,
      'Spam',
      `Spam message number ${i + 1}`,
      3_000 + i * 60,
    ),
  );
  return [...named, ...filler];
}

/** Stands in for the server: keeps each review so a reload shows it, and answers like `PUT …/review`. */
export function createMockModerationService(
  seed: ModerationEntryDto[] = seedModeration(),
  reviewerId: string = MOCK_ADMIN_USER_ID,
): ModerationService {
  const reviews = new Map<string, ModerationReviewDto>();
  const withReviews = () => seed.map((entry) => ({ ...entry, review: reviews.get(entry.messageId) ?? null }));
  return {
    list: ({ limit, cursor }) => {
      const all = withReviews();
      const start = cursor === undefined ? 0 : Number(cursor);
      const items = all.slice(start, start + limit);
      const next = start + items.length;
      return Promise.resolve({
        ok: true,
        value: { items, nextCursor: next < all.length ? String(next) : null },
      });
    },
    review: (messageId, request) => {
      if (!seed.some((entry) => entry.messageId === messageId)) {
        return Promise.resolve({
          ok: false,
          error: { code: 'NOT_FOUND', message: 'moderation entry not found', status: 404 },
        });
      }
      if (request.decision === 'pending') {
        reviews.delete(messageId);
        return Promise.resolve({ ok: true, value: { messageId, review: null } });
      }
      const review: ModerationReviewDto = {
        decision: request.decision,
        reason: request.reason ?? null,
        reviewerId,
        decidedAt: new Date().toISOString(),
        restored: request.decision === 'rejected' && request.reason === 'wrongRetraction',
      };
      reviews.set(messageId, review);
      return Promise.resolve({ ok: true, value: { messageId, review } });
    },
  };
}

export const moderationService: ModerationService = chooseService(getFeatureFlags().USE_MOCK_ADMIN, {
  mock: () => createMockModerationService(),
  real: createRealModerationService,
});
