import { describe, expect, it } from 'vitest';
import type { MemberDto } from '@chat/contract/api/member';
import type { SendingMessage, SentMessage } from './types';
import {
  canAskAi,
  canSummarizeThread,
  canTranslateMessage,
  computeFallbackSummaryRange,
  computeUnreadSummaryRange,
  defaultTargetLang,
  describeAiError,
  extractAiQuestion,
  hasAiMention,
  matchesAiMentionQuery,
  resolveAiStatusAnnouncement,
} from './ai';

const msg = (seq: number, overrides: Partial<SentMessage> = {}): SentMessage => ({
  status: 'sent',
  id: `m-${seq}`,
  conversationId: 'c1',
  senderId: 'u2',
  senderDisplayName: 'Alice',
  kind: 'text',
  body: `Message ${seq}`,
  clientMsgId: `cm-${seq}`,
  seq,
  createdAt: '2026-11-11T00:00:00.000Z',
  ...overrides,
});

const member = (userId: string, lastReadSeq: number, joinedAtSeq = 0): MemberDto => ({
  userId,
  role: 'member',
  joinedAtSeq,
  lastReadSeq,
  lastDeliveredSeq: lastReadSeq,
  displayName: userId,
  avatarUrl: null,
});

describe('chat/model/ai', () => {
  it('computes defaultTargetLang matching the active UI locale', () => {
    expect(defaultTargetLang('vi')).toBe('vi');
    expect(defaultTargetLang('en')).toBe('en');
  });

  it('canTranslateMessage only allows live, non-empty sent text messages when enabled', () => {
    const live = msg(1);
    const retracted = msg(2, { retractedAt: '2026-11-11T00:01:00.000Z', body: '' });
    const image = msg(3, { kind: 'image', body: '' });
    const sending: SendingMessage = {
      status: 'sending',
      clientMsgId: 'cm-s',
      conversationId: 'c1',
      senderId: 'u1',
      kind: 'text',
      body: 'hi',
      createdAt: '2026-11-11T00:00:00.000Z',
    };

    expect(canTranslateMessage(live, true)).toBe(true);
    expect(canTranslateMessage(live, false)).toBe(false);
    expect(canTranslateMessage(retracted, true)).toBe(false);
    expect(canTranslateMessage(image, true)).toBe(false);
    expect(canTranslateMessage(sending, true)).toBe(false);
  });

  it('computeUnreadSummaryRange returns null below 3 unread texts and captures >=3 bounds', () => {
    const messages = [msg(1), msg(2), msg(3), msg(4)];
    const members = [member('u1', 2)];
    expect(
      computeUnreadSummaryRange({
        messages,
        members,
        myUserId: 'u1',
        initialLastReadSeq: 2,
      }),
    ).toBeNull();

    const fiveMessages = [msg(1), msg(2), msg(3), msg(4), msg(5)];
    expect(
      computeUnreadSummaryRange({
        messages: fiveMessages,
        members,
        myUserId: 'u1',
        initialLastReadSeq: 2,
      }),
    ).toEqual({ fromSeq: 3, toSeq: 5, count: 3 });
  });

  it('computeUnreadSummaryRange ignores the reader\'s own messages (QA BUG-2: sent 8, saw "unread (8)")', () => {
    const own = Array.from({ length: 8 }, (_, idx) => msg(idx + 1, { senderId: 'u1' }));
    expect(
      computeUnreadSummaryRange({
        messages: own,
        members: [member('u1', 0)],
        myUserId: 'u1',
        initialLastReadSeq: 0,
      }),
    ).toBeNull();

    // Mixed: 3 from others + 5 own after the watermark -> count 3, bounds on others' messages.
    const mixed = [
      msg(1, { senderId: 'u2' }),
      msg(2, { senderId: 'u1' }),
      msg(3, { senderId: 'u2' }),
      msg(4, { senderId: 'u1' }),
      msg(5, { senderId: 'u1' }),
      msg(6, { senderId: 'u2' }),
      msg(7, { senderId: 'u1' }),
      msg(8, { senderId: 'u1' }),
    ];
    expect(
      computeUnreadSummaryRange({
        messages: mixed,
        members: [member('u1', 0)],
        myUserId: 'u1',
        initialLastReadSeq: 0,
      }),
    ).toEqual({ fromSeq: 1, toSeq: 6, count: 3 });
  });

  it('computeUnreadSummaryRange enforces joinedAtSeq, ignores retracted/media, and caps at 200 messages', () => {
    const many = Array.from({ length: 210 }, (_, idx) => msg(idx + 1));
    const range = computeUnreadSummaryRange({
      messages: [
        msg(0),
        ...many,
        msg(211, { kind: 'image', body: '' }),
        msg(212, { body: '', retractedAt: 'x' }),
      ],
      members: [member('u1', 0, 5)],
      myUserId: 'u1',
      initialLastReadSeq: 0,
    });
    // seq > 5 => 6..210 => 205 eligible -> windowed to last 200 (seq 11..210)
    expect(range).toEqual({ fromSeq: 11, toSeq: 210, count: 205 });
  });

  it('computeFallbackSummaryRange caps manual summaries to latest 50 eligible messages', () => {
    const seventy = Array.from({ length: 70 }, (_, idx) => msg(idx + 1));
    expect(canSummarizeThread(seventy, true)).toBe(true);
    expect(computeFallbackSummaryRange(seventy, [member('u1', 70)], 'u1')).toEqual({
      fromSeq: 21,
      toSeq: 70,
      count: 50,
    });
  });

  it('describeAiError maps 429 user_daily, global quotas, 503 unavailable, and 403 consent mismatches', () => {
    const userLimit = describeAiError(
      {
        code: 'RATE_LIMITED',
        message: 'quota exceeded',
        status: 429,
        detail: { retryAfterSec: 60, resetAt: '2026-11-11T00:00:00.000Z', scope: 'user_daily' },
      },
      'en',
    );
    expect(userLimit).toMatchObject({ key: 'ai.error.rateLimitUserDaily' });

    const globalLimit = describeAiError(
      {
        code: 'RATE_LIMITED',
        message: 'budget exceeded',
        status: 429,
        detail: { retryAfterSec: 3600, resetAt: '2026-12-01T00:00:00.000Z', scope: 'global_monthly' },
      },
      'vi',
    );
    expect(globalLimit).toMatchObject({ key: 'ai.error.rateLimitGlobal' });

    expect(describeAiError({ code: 'UNAVAILABLE', message: 'kill switch', status: 503 }, 'vi')).toEqual({
      key: 'ai.error.unavailable',
    });

    expect(
      describeAiError({ code: 'FORBIDDEN', message: 'User consent required', status: 403 }, 'en'),
    ).toEqual({
      key: 'ai.error.consentRequired',
    });
  });

  it('detects @ottAI mentions, extracts questions, and guards canAskAi', () => {
    expect(hasAiMention('@ottAI tóm tắt giúp')).toBe(true);
    expect(hasAiMention('email@ottai.com')).toBe(false);
    expect(extractAiQuestion('@ottAI: deadline là khi nào?')).toBe('deadline là khi nào?');
    expect(extractAiQuestion('@ottAI   ')).toBeNull();

    const askable = msg(10, { body: '@ottAI tóm tắt giúp' });
    const retracted = msg(11, { body: '@ottAI retracted', retractedAt: '2026-11-18T00:00:00Z' });
    const emptyMention = msg(12, { body: '@ottAI' });
    expect(canAskAi(askable, true)).toBe(true);
    expect(canAskAi(askable, false)).toBe(false);
    expect(canAskAi(retracted, true)).toBe(false);
    expect(canAskAi(emptyMention, true)).toBe(false);
  });

  it('matches partial @ottAI composer queries cleanly', () => {
    expect(matchesAiMentionQuery('')).toBe(true);
    expect(matchesAiMentionQuery('ot')).toBe(true);
    expect(matchesAiMentionQuery('OTTai')).toBe(true);
    expect(matchesAiMentionQuery('ottai extra')).toBe(false);
    expect(matchesAiMentionQuery('binh')).toBe(false);
  });

  it('announces askReady and askFailed transitions cleanly via resolveAiStatusAnnouncement', () => {
    const sentIds = new Set(['m1']);
    const t0 = resolveAiStatusAnnouncement(null, 'c1', undefined, {}, sentIds, {});
    expect(t0.announcementKey).toBeNull();

    const t1 = resolveAiStatusAnnouncement(t0.next, 'c1', undefined, {}, sentIds, {
      m1: { activeLang: 'vi', visible: true, loading: true, error: null, results: {} },
    });
    expect(t1.startedLoading).toBe(true);
    expect(t1.announcementKey).toBeNull();

    const t2 = resolveAiStatusAnnouncement(t1.next, 'c1', undefined, {}, sentIds, {
      m1: {
        activeLang: 'vi',
        visible: true,
        loading: false,
        error: null,
        results: { vi: { answer: 'Ok', contextCount: 1, cached: false } },
      },
    });
    expect(t2.announcementKey).toBe('ai.status.askReady');

    const t3 = resolveAiStatusAnnouncement(t1.next, 'c1', undefined, {}, sentIds, {
      m1: {
        activeLang: 'vi',
        visible: true,
        loading: false,
        error: { code: 'UNAVAILABLE', message: 'down', status: 503 },
        results: {},
      },
    });
    expect(t3.announcementKey).toBe('ai.status.askFailed');
  });
});
