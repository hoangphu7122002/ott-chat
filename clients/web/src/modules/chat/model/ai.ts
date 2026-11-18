import { OTT_AI_HANDLE } from '@chat/contract/api/ai';
import type { MemberDto } from '@chat/contract/api/member';
import { ErrorCode } from '@ott/kernel';
import type { ApiError } from '@web/api';
import { apiErrorText, extractRateLimitDetail } from '@web/api';
import type { FailureText, Locale } from '@web/shared/i18n';
import type {
  AiLang,
  ConversationSummaryState,
  MessageAskState,
  MessageTranslationState,
  PerMessageAiState,
} from '@web/stores/aiResultsStore';
import type { ChatMessage, SentMessage } from './types';

const MIN_UNREAD_BANNER_COUNT = 3;
const MAX_SUMMARY_MESSAGES = 200;
const FALLBACK_SUMMARY_LIMIT = 50;

export interface SummaryRange {
  readonly fromSeq: number;
  readonly toSeq: number;
  readonly count: number;
}

export function defaultTargetLang(locale: Locale): AiLang {
  return locale === 'en' ? 'en' : 'vi';
}

export function alternateAiLang(lang: AiLang): AiLang {
  return lang === 'vi' ? 'en' : 'vi';
}

export function canTranslateMessage(message: ChatMessage, translateEnabled: boolean): boolean {
  return (
    translateEnabled &&
    message.status === 'sent' &&
    message.kind === 'text' &&
    message.retractedAt === undefined &&
    message.body.trim().length > 0
  );
}

const AI_MENTION_DETECT_RE = /(?:^|[^\p{L}\p{N}_.])@ottai(?![\p{L}\p{N}_])/iu;
const AI_MENTION_STRIP_RE = /(^|[^\p{L}\p{N}_.])@ottai(?![\p{L}\p{N}_])/giu;
const COMPOSER_MENTION_QUERY_RE = /(?:^|[^\p{L}\p{N}_.])(@[a-zA-Z0-9_]*)$/u;

export function hasAiMention(body: string): boolean {
  return AI_MENTION_DETECT_RE.test(body);
}

export function extractAiQuestion(body: string): string | null {
  if (!hasAiMention(body)) return null;
  const stripped = body
    .replace(AI_MENTION_STRIP_RE, '$1')
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/^[\s,:;-]+/, '')
    .trim();
  return stripped.length > 0 ? stripped : null;
}

export function canAskAi(message: ChatMessage, smartReplyEnabled: boolean): boolean {
  return (
    smartReplyEnabled &&
    message.status === 'sent' &&
    message.kind === 'text' &&
    message.retractedAt === undefined &&
    extractAiQuestion(message.body) !== null
  );
}

export interface ComposerMentionMatch {
  readonly startIndex: number;
  readonly endIndex: number;
  readonly query: string;
}

export function detectComposerMentionQuery(body: string, caretIndex: number): ComposerMentionMatch | null {
  const safeCaret = Math.max(0, Math.min(caretIndex, body.length));
  const prefix = body.slice(0, safeCaret);
  const match = COMPOSER_MENTION_QUERY_RE.exec(prefix);
  const token = match?.[1];
  if (token === undefined) return null;

  const partial = token.slice(1).toLowerCase();
  if (!'ottai'.startsWith(partial)) return null;

  return {
    startIndex: safeCaret - token.length,
    endIndex: safeCaret,
    query: token,
  };
}

export function applyComposerMention(
  body: string,
  match: { readonly startIndex: number; readonly endIndex: number },
): { readonly nextBody: string; readonly nextCaretIndex: number } {
  const before = body.slice(0, match.startIndex);
  const after = body.slice(match.endIndex);
  const spacer = after.startsWith(' ') ? '' : ' ';
  const inserted = `${OTT_AI_HANDLE}${spacer}`;
  const nextBody = `${before}${inserted}${after}`;
  return {
    nextBody,
    nextCaretIndex: before.length + OTT_AI_HANDLE.length + 1,
  };
}

function liveTextMessages(messages: readonly ChatMessage[], joinedAtSeq = 0): SentMessage[] {
  return messages.filter(
    (m): m is SentMessage =>
      m.status === 'sent' &&
      m.kind === 'text' &&
      m.retractedAt === undefined &&
      m.body.trim().length > 0 &&
      m.seq > joinedAtSeq,
  );
}

export function canSummarizeThread(
  messages: readonly ChatMessage[],
  summarizeEnabled: boolean,
  joinedAtSeq = 0,
): boolean {
  return summarizeEnabled && liveTextMessages(messages, joinedAtSeq).length > 0;
}

/**
 * Computes the unread text message range `[fromSeq, toSeq]` using the snapshotted
 * `initialLastReadSeq` captured BEFORE `useReadReceipts` advances `lastReadSeq`
 * after its 800ms debounce timer (E18 plan Wave 3).
 * Caps at `MAX_SUMMARY_MESSAGES` (200) newest unread messages to match server bounds.
 */
export function computeUnreadSummaryRange({
  messages,
  members,
  myUserId,
  initialLastReadSeq,
}: {
  readonly messages: readonly ChatMessage[];
  readonly members: readonly MemberDto[];
  readonly myUserId: string | null;
  readonly initialLastReadSeq: number | null;
}): SummaryRange | null {
  if (myUserId === null || initialLastReadSeq === null) return null;
  const me = members.find((m) => m.userId === myUserId);
  const floorSeq = Math.max(initialLastReadSeq, me?.joinedAtSeq ?? 0);

  const unread = liveTextMessages(messages, floorSeq).sort((a, b) => a.seq - b.seq);
  if (unread.length < MIN_UNREAD_BANNER_COUNT) return null;

  const windowed = unread.slice(-MAX_SUMMARY_MESSAGES);
  const first = windowed[0];
  const last = windowed.at(-1);
  if (!first || !last) return null;

  return {
    fromSeq: first.seq,
    toSeq: last.seq,
    count: unread.length,
  };
}

/**
 * Computes a manual summary range covering up to the last 50 live text messages
 * visible in the thread (when the header Summarize button is used directly).
 */
export function computeFallbackSummaryRange(
  messages: readonly ChatMessage[],
  members: readonly MemberDto[],
  myUserId: string | null,
): SummaryRange | null {
  const me = myUserId === null ? undefined : members.find((m) => m.userId === myUserId);
  const eligible = liveTextMessages(messages, me?.joinedAtSeq ?? 0).sort((a, b) => a.seq - b.seq);
  if (eligible.length === 0) return null;

  const windowed = eligible.slice(-FALLBACK_SUMMARY_LIMIT);
  const first = windowed[0];
  const last = windowed.at(-1);
  if (!first || !last) return null;

  return {
    fromSeq: first.seq,
    toSeq: last.seq,
    count: windowed.length,
  };
}

export function isConsentMissingError(error: ApiError): boolean {
  return (
    (error.code === ErrorCode.Forbidden || error.status === 403) && /consent|privacy/i.test(error.message)
  );
}

export function isServiceUnavailableError(error: ApiError): boolean {
  return error.code === ErrorCode.Unavailable || error.status === 503;
}

function formatResetTime(resetAt: string, locale: Locale): string {
  const date = new Date(resetAt);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleTimeString(locale === 'vi' ? 'vi-VN' : 'en-US', {
    hour: '2-digit',
    minute: '2-digit',
  });
}

/**
 * Maps AI gateway & chat errors to friendly, locale-aware `FailureText` messages.
 */
export function describeAiError(error: ApiError, locale: Locale): FailureText {
  const rateLimit = extractRateLimitDetail(error);
  if (rateLimit !== undefined) {
    const resetTime = rateLimit.resetAt !== undefined ? formatResetTime(rateLimit.resetAt, locale) : '';
    if (resetTime !== '' && rateLimit.scope === 'user_daily') {
      return { key: 'ai.error.rateLimitUserDaily', vars: { resetTime } };
    }
    if (resetTime !== '' && (rateLimit.scope === 'global_daily' || rateLimit.scope === 'global_monthly')) {
      return { key: 'ai.error.rateLimitGlobal', vars: { resetTime } };
    }
    return { key: 'ai.error.rateLimitGeneric' };
  }

  if (isServiceUnavailableError(error)) {
    return { key: 'ai.error.unavailable' };
  }

  if (isConsentMissingError(error)) {
    return { key: 'ai.error.consentRequired' };
  }

  return apiErrorText(error);
}

export type AiStatusAnnouncementKey =
  | 'ai.status.summaryReady'
  | 'ai.status.summaryFailed'
  | 'ai.status.translationReady'
  | 'ai.status.translationFailed'
  | 'ai.status.askReady'
  | 'ai.status.askFailed';

export interface AiLoadingSnapshot {
  readonly conversationId: string;
  readonly summaryLoading: boolean;
  readonly loadingTranslationIds: ReadonlySet<string>;
  readonly loadingAskIds: ReadonlySet<string>;
}

function snapshotAiLoading(
  conversationId: string,
  summaryState: ConversationSummaryState | undefined,
  translationsByMessage: Readonly<Record<string, MessageTranslationState>>,
  sentMessageIds: ReadonlySet<string>,
  asksByMessage: Readonly<Record<string, MessageAskState>>,
): AiLoadingSnapshot {
  const loadingTranslationIds = new Set<string>();
  const loadingAskIds = new Set<string>();
  for (const id of sentMessageIds) {
    if (translationsByMessage[id]?.loading === true) {
      loadingTranslationIds.add(id);
    }
    if (asksByMessage[id]?.loading === true) {
      loadingAskIds.add(id);
    }
  }
  return {
    conversationId,
    summaryLoading: summaryState?.loading === true,
    loadingTranslationIds,
    loadingAskIds,
  };
}

function hasNewLoading(prevIds: ReadonlySet<string>, nextIds: ReadonlySet<string>): boolean {
  for (const id of nextIds) {
    if (!prevIds.has(id)) return true;
  }
  return false;
}

function findPerMessageTransitionKey<T>(
  prevLoadingIds: ReadonlySet<string>,
  sentMessageIds: ReadonlySet<string>,
  entries: Readonly<Record<string, PerMessageAiState<T>>>,
  readyKey: AiStatusAnnouncementKey,
  failedKey: AiStatusAnnouncementKey,
): AiStatusAnnouncementKey | null {
  for (const id of prevLoadingIds) {
    if (!sentMessageIds.has(id)) continue;
    const entry = entries[id];
    if (entry === undefined || entry.loading) continue;
    if (entry.error !== null) return failedKey;
    if (entry.results[entry.activeLang] !== undefined) return readyKey;
  }
  return null;
}

/**
 * Computes a polite screen-reader announcement key (`EVAL D13`) when the active
 * conversation's summary, message translation, or `@ottAI` ask in it transitions
 * from `loading: true` to settled (`error` or ready). Never announces on initial
 * mount or across conversation switches, and never exposes internal `seq` numbers.
 */
export function resolveAiStatusAnnouncement(
  prev: AiLoadingSnapshot | null,
  conversationId: string,
  summaryState: ConversationSummaryState | undefined,
  translationsByMessage: Readonly<Record<string, MessageTranslationState>>,
  sentMessageIds: ReadonlySet<string>,
  asksByMessage: Readonly<Record<string, MessageAskState>> = {},
): {
  readonly announcementKey: AiStatusAnnouncementKey | null;
  readonly startedLoading: boolean;
  readonly next: AiLoadingSnapshot;
} {
  const next = snapshotAiLoading(
    conversationId,
    summaryState,
    translationsByMessage,
    sentMessageIds,
    asksByMessage,
  );
  if (prev === null || prev.conversationId !== conversationId) {
    return { announcementKey: null, startedLoading: false, next };
  }

  const startedLoading =
    (!prev.summaryLoading && next.summaryLoading) ||
    hasNewLoading(prev.loadingTranslationIds, next.loadingTranslationIds) ||
    hasNewLoading(prev.loadingAskIds, next.loadingAskIds);

  let announcementKey: AiStatusAnnouncementKey | null = null;
  if (prev.summaryLoading && summaryState !== undefined && !summaryState.loading) {
    if (summaryState.error !== null) {
      announcementKey = 'ai.status.summaryFailed';
    } else if (summaryState.results[summaryState.targetLang] !== undefined) {
      announcementKey = 'ai.status.summaryReady';
    }
  }

  announcementKey ??= findPerMessageTransitionKey(
    prev.loadingTranslationIds,
    sentMessageIds,
    translationsByMessage,
    'ai.status.translationReady',
    'ai.status.translationFailed',
  );
  announcementKey ??= findPerMessageTransitionKey(
    prev.loadingAskIds,
    sentMessageIds,
    asksByMessage,
    'ai.status.askReady',
    'ai.status.askFailed',
  );

  return { announcementKey, startedLoading, next };
}
