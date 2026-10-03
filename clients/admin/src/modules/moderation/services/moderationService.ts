import type { ModerationEntryDto, ModerationPageDto } from '@chat/contract/api/admin';
import { apiCall, httpClient } from '@admin/api/httpClient';
import { chooseService, getFeatureFlags } from '@admin/configs/env.config';
import type { ApiResult } from '@admin/api/errors';

export interface ModerationQuery {
  readonly limit: number;
  readonly cursor?: string | undefined;
}

/** `GET /admin/moderation` (D-126): the messages moderation retracted, newest first. */
export interface ModerationService {
  list(query: ModerationQuery): Promise<ApiResult<ModerationPageDto>>;
}

function createRealModerationService(): ModerationService {
  return {
    list: ({ limit, cursor }) =>
      apiCall(() =>
        httpClient.get<ModerationPageDto>('/admin/moderation', {
          params: { limit, ...(cursor === undefined ? {} : { cursor }) },
        }),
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

export function createMockModerationService(
  seed: ModerationEntryDto[] = seedModeration(),
): ModerationService {
  return {
    list: ({ limit, cursor }) => {
      const start = cursor === undefined ? 0 : Number(cursor);
      const items = seed.slice(start, start + limit);
      const next = start + items.length;
      return Promise.resolve({
        ok: true,
        value: { items, nextCursor: next < seed.length ? String(next) : null },
      });
    },
  };
}

export const moderationService: ModerationService = chooseService(getFeatureFlags().USE_MOCK_ADMIN, {
  mock: () => createMockModerationService(),
  real: createRealModerationService,
});
