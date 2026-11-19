// @vitest-environment happy-dom
import { act, createElement, useEffect, useMemo, useRef, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AI_PRIVACY_NOTICE_TEXT, AI_PRIVACY_NOTICE_VERSION } from '@ai/contract/api/ai';
import { I18nProvider, en, useI18n, vi as viCatalogue } from '@web/shared/i18n';
import {
  OTT_AI_PICKER_ID,
  resolveAiStatusAnnouncement,
  type AiLoadingSnapshot,
} from '@web/modules/chat/model/ai';
import type { SentMessage } from '@web/modules/chat/model/types';
import { useAiResultsStore } from '@web/stores/aiResultsStore';
import { useAiAssistant } from '@web/modules/chat/hooks/useAiAssistant';
import { AiAssistantReply } from './AiAssistantReply';
import { AiConsentDialog } from './AiConsentDialog';
import { MentionPicker } from './MentionPicker';
import { MessageTranslation } from './MessageTranslation';
import { SummaryCard } from './SummaryCard';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const mockState = {
  smartReplyEnabled: true,
  smartReplyConsent: true,
  acceptConsent: vi.fn(),
  invalidateStatus: vi.fn(),
  askAi: vi.fn(),
};

vi.mock('@web/modules/auth', () => ({
  useAuthContext: () => ({
    status: 'signedIn',
    user: { id: 'u1', email: 'u1@example.test', displayName: 'User 1' },
  }),
}));

vi.mock('@web/modules/chat/hooks/useAiStatus', () => ({
  useAiStatus: () => ({
    status: {
      summarize: { enabled: true, hasConsent: true },
      translate: { enabled: true, hasConsent: true },
      smartReply: { enabled: mockState.smartReplyEnabled, hasConsent: mockState.smartReplyConsent },
      noticeVersion: AI_PRIVACY_NOTICE_VERSION,
    },
    isLoading: false,
    acceptConsent: mockState.acceptConsent,
    invalidateStatus: mockState.invalidateStatus,
  }),
}));

vi.mock('@web/modules/chat/hooks/useChatService', () => ({
  useChatService: () => ({
    translateMessage: vi.fn(),
    summarizeConversation: vi.fn(),
    askAi: mockState.askAi,
  }),
}));

const sampleMessage: SentMessage = {
  status: 'sent',
  id: 'm1',
  conversationId: 'c1',
  senderId: 'u2',
  senderDisplayName: 'Alice',
  kind: 'text',
  body: 'Hello world',
  clientMsgId: 'cm1',
  seq: 12,
  createdAt: '2026-11-11T00:00:00.000Z',
};

let container: HTMLElement;
let root: Root;
let client: QueryClient;

async function renderWithProviders(
  element: React.ReactElement,
  initialLocale: 'en' | 'vi' = 'en',
): Promise<HTMLElement> {
  await act(async () => {
    root.render(
      createElement(
        QueryClientProvider,
        { client },
        createElement(I18nProvider, { key: initialLocale, initialLocale, children: element }),
      ),
    );
  });
  return container;
}

describe('E18 AI UI components', () => {
  beforeEach(() => {
    useAiResultsStore.getState().reset();
    mockState.smartReplyEnabled = true;
    mockState.smartReplyConsent = true;
    mockState.acceptConsent.mockReset();
    mockState.invalidateStatus.mockReset();
    mockState.askAi.mockReset();
    client = new QueryClient();
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);

    // happy-dom leaves HTMLDialogElement.prototype.showModal unimplemented.
    if (typeof HTMLDialogElement !== 'undefined' && !HTMLDialogElement.prototype.showModal) {
      HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
        this.open = true;
      };
      HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) {
        this.open = false;
      };
    }
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
    });
    container.remove();
    client.clear();
  });

  it('MessageTranslation renders AI-generated badge, escapes XSS payloads, and never emits <p class="whitespace-pre-wrap">', async () => {
    useAiResultsStore.getState().resolveTranslation({
      messageId: 'm1',
      targetLang: 'vi',
      text: 'Xin chào <script>alert(1)</script>',
      cached: false,
    });

    const el = await renderWithProviders(
      createElement(MessageTranslation, { message: sampleMessage, isMine: false }),
      'en',
    );
    const html = el.innerHTML;
    expect(html).toContain('AI-generated');
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
    expect(html).not.toContain('<script>');
    expect(html).not.toContain('<p class="whitespace-pre-wrap');
    expect(html).toContain('Show original');
  });

  it('SummaryCard renders Vietnamese labels, escapes XSS payloads, and shows message count without exposing #seq numbers', async () => {
    useAiResultsStore.getState().resolveSummary({
      conversationId: 'c1',
      fromSeq: 12,
      toSeq: 25,
      messageCount: 14,
      targetLang: 'vi',
      summary: '- Điểm chính <img src=x onerror=alert(1)>',
      cached: true,
    });

    const el = await renderWithProviders(createElement(SummaryCard, { conversationId: 'c1' }), 'vi');
    const html = el.innerHTML;
    expect(html).toContain('Tóm tắt cuộc trò chuyện');
    expect(html).toContain('Do AI tạo');
    expect(html).toContain('Dựa trên 14 tin nhắn');
    expect(html).toContain('&lt;img src=x onerror=alert(1)&gt;');
    expect(html).not.toContain('<img');
    expect(html).not.toContain('#12');
    expect(html).not.toContain('#25');
  });

  it('AiConsentDialog renders privacy notice text and version when pendingConsent is open', async () => {
    useAiResultsStore.getState().openConsentPrompt({
      kind: 'translate',
      messageId: 'm1',
      conversationId: 'c1',
      targetLang: 'vi',
    });

    const el = await renderWithProviders(createElement(AiConsentDialog), 'vi');
    const html = el.innerHTML;
    expect(html).toContain('Thông báo xử lý dữ liệu AI');
    expect(html).toContain(AI_PRIVACY_NOTICE_TEXT.vi);
    expect(html).toContain(AI_PRIVACY_NOTICE_VERSION);
    expect(html).toContain('Tôi đồng ý');
  });

  it('MessageTranslation Retry button carries tap-target and pointer-fine:min-h-8 classes (a mouse may shrink it; a finger may not)', async () => {
    useAiResultsStore.getState().failTranslation('m1', 'vi', {
      code: 'UNAVAILABLE',
      message: 'down',
      status: 503,
    });

    const el = await renderWithProviders(
      createElement(MessageTranslation, { message: sampleMessage, isMine: false }),
      'en',
    );
    const retryButton = [...el.querySelectorAll('button')].find((btn) => btn.textContent === 'Retry');
    expect(retryButton).toBeDefined();
    expect(retryButton?.className).toContain('tap-target');
    expect(retryButton?.className).toContain('pointer-fine:min-h-8');
  });

  it('SummaryCard Retry button carries tap-target and pointer-fine:min-h-8 classes (a mouse may shrink it; a finger may not)', async () => {
    useAiResultsStore.getState().startSummary('c1', 12, 25, 'vi');
    useAiResultsStore.getState().failSummary('c1', {
      code: 'UNAVAILABLE',
      message: 'down',
      status: 503,
    });

    const el = await renderWithProviders(createElement(SummaryCard, { conversationId: 'c1' }), 'en');
    const retryButton = [...el.querySelectorAll('button')].find((btn) => btn.textContent === 'Retry');
    expect(retryButton).toBeDefined();
    expect(retryButton?.className).toContain('tap-target');
    expect(retryButton?.className).toContain('pointer-fine:min-h-8');
  });

  it('SummaryCard shows truncated badge in en and vi only when truncated is true and omits #seq', async () => {
    useAiResultsStore.getState().resolveSummary({
      conversationId: 'c1',
      fromSeq: 12,
      toSeq: 25,
      messageCount: 14,
      targetLang: 'en',
      summary: '- Bullet one',
      cached: false,
      truncated: true,
    });

    const enEl = await renderWithProviders(createElement(SummaryCard, { conversationId: 'c1' }), 'en');
    expect(enEl.innerHTML).toContain('Partial (length limit)');
    expect(enEl.innerHTML).not.toContain('#12');
    expect(enEl.innerHTML).not.toContain('#25');

    await act(async () => {
      useAiResultsStore.getState().resolveSummary({
        conversationId: 'c1',
        fromSeq: 12,
        toSeq: 25,
        messageCount: 14,
        targetLang: 'vi',
        summary: '- Điểm chính',
        cached: false,
        truncated: true,
      });
    });
    const viEl = await renderWithProviders(createElement(SummaryCard, { conversationId: 'c1' }), 'vi');
    expect(viEl.innerHTML).toContain('Tóm tắt một phần (giới hạn độ dài)');
    expect(viEl.innerHTML).not.toContain('#12');
    expect(viEl.innerHTML).not.toContain('#25');

    await act(async () => {
      useAiResultsStore.getState().resolveSummary({
        conversationId: 'c1',
        fromSeq: 12,
        toSeq: 25,
        messageCount: 14,
        targetLang: 'en',
        summary: '- Complete summary',
        cached: false,
      });
    });
    const fullEnEl = await renderWithProviders(createElement(SummaryCard, { conversationId: 'c1' }), 'en');
    expect(fullEnEl.innerHTML).not.toContain('Partial (length limit)');

    await act(async () => {
      useAiResultsStore.getState().resolveSummary({
        conversationId: 'c1',
        fromSeq: 12,
        toSeq: 25,
        messageCount: 14,
        targetLang: 'vi',
        summary: '- Đủ nội dung',
        cached: false,
        truncated: false,
      });
    });
    const fullViEl = await renderWithProviders(createElement(SummaryCard, { conversationId: 'c1' }), 'vi');
    expect(fullViEl.innerHTML).not.toContain('Tóm tắt một phần (giới hạn độ dài)');
  });

  it('defines matching Task 6 and FR-10.4 i18n keys in both en and vi catalogues', () => {
    const requiredKeys = [
      'ai.summarize.truncated',
      'ai.status.summaryReady',
      'ai.status.summaryFailed',
      'ai.status.translationReady',
      'ai.status.translationFailed',
      'ai.ask.action',
      'ai.ask.title',
      'ai.ask.loading',
      'ai.ask.hide',
      'ai.ask.suggestionHint',
      'ai.status.askReady',
      'ai.status.askFailed',
    ] as const;

    const enMap: Record<string, string> = en;
    const viMap: Record<string, string> = viCatalogue;

    for (const key of requiredKeys) {
      expect(enMap[key]).toBeTruthy();
      expect(viMap[key]).toBeTruthy();
    }
    expect(Object.keys(en).sort()).toEqual(Object.keys(viCatalogue).sort());
  });

  it('announces AI summary and translation transitions politely without announcing on mount, conversation switch, or exposing #seq', async () => {
    function AiLiveRegionHarness({
      conversationId,
      messageIds,
    }: {
      readonly conversationId: string;
      readonly messageIds: readonly string[];
    }) {
      const { t } = useI18n();
      const summaryState = useAiResultsStore((state) => state.summariesByConversation[conversationId]);
      const translationsByMessage = useAiResultsStore((state) => state.translationsByMessage);
      const sentMessageIds = useMemo(() => new Set(messageIds), [messageIds]);
      const [announcement, setAnnouncement] = useState('');
      const aiLoadingRef = useRef<AiLoadingSnapshot | null>(null);

      useEffect(() => {
        setAnnouncement('');
      }, [conversationId]);

      useEffect(() => {
        const { announcementKey, startedLoading, next } = resolveAiStatusAnnouncement(
          aiLoadingRef.current,
          conversationId,
          summaryState,
          translationsByMessage,
          sentMessageIds,
        );
        aiLoadingRef.current = next;
        if (announcementKey !== null) {
          setAnnouncement(t(announcementKey));
        } else if (startedLoading) {
          setAnnouncement('');
        }
      }, [conversationId, summaryState, translationsByMessage, sentMessageIds, t]);

      return createElement(
        'div',
        { role: 'status', 'aria-live': 'polite', 'aria-atomic': 'true', className: 'sr-only' },
        announcement,
      );
    }

    // Pre-existing settled AI state in store before mount must NOT announce on mount.
    useAiResultsStore.getState().resolveSummary({
      conversationId: 'c1',
      fromSeq: 1,
      toSeq: 12,
      messageCount: 12,
      targetLang: 'en',
      summary: 'Already ready',
      cached: true,
    });
    useAiResultsStore.getState().resolveTranslation({
      messageId: 'm1',
      targetLang: 'en',
      text: 'Already translated',
      cached: true,
    });

    const el = await renderWithProviders(
      createElement(AiLiveRegionHarness, { conversationId: 'c1', messageIds: ['m1', 'm2'] }),
      'en',
    );
    const liveRegion = (): HTMLElement | null => el.querySelector('[role="status"][aria-live="polite"]');
    expect(liveRegion()?.textContent).toBe('');

    // Summary loading -> ready announces politely without #seq.
    await act(async () => {
      useAiResultsStore.getState().startSummary('c1', 1, 20, 'en');
    });
    expect(liveRegion()?.textContent).toBe('');

    await act(async () => {
      useAiResultsStore.getState().resolveSummary({
        conversationId: 'c1',
        fromSeq: 1,
        toSeq: 20,
        messageCount: 20,
        targetLang: 'en',
        summary: 'Summary body',
        cached: false,
      });
    });
    expect(liveRegion()?.textContent).toBe('Conversation summary ready');
    expect(liveRegion()?.textContent).not.toMatch(/#\d+/);

    // Summary loading -> error announces failure politely.
    await act(async () => {
      useAiResultsStore.getState().startSummary('c1', 1, 20, 'vi');
    });
    expect(liveRegion()?.textContent).toBe('');
    await act(async () => {
      useAiResultsStore.getState().failSummary('c1', { code: 'UNAVAILABLE', message: 'down', status: 503 });
    });
    expect(liveRegion()?.textContent).toBe('Could not summarize conversation');

    // Translation loading -> ready and loading -> error announce politely.
    await act(async () => {
      useAiResultsStore.getState().startTranslation('m2', 'en');
    });
    expect(liveRegion()?.textContent).toBe('');
    await act(async () => {
      useAiResultsStore.getState().resolveTranslation({
        messageId: 'm2',
        targetLang: 'en',
        text: 'Translated text',
        cached: false,
      });
    });
    expect(liveRegion()?.textContent).toBe('Message translation ready');

    await act(async () => {
      useAiResultsStore.getState().startTranslation('m1', 'vi');
    });
    expect(liveRegion()?.textContent).toBe('');
    await act(async () => {
      useAiResultsStore.getState().failTranslation('m1', 'vi', {
        code: 'UNAVAILABLE',
        message: 'down',
        status: 503,
      });
    });
    expect(liveRegion()?.textContent).toBe('Could not translate message');

    // Background translation outside this conversation's messageIds must not announce.
    await act(async () => {
      useAiResultsStore.getState().startTranslation('m-other', 'en');
      useAiResultsStore.getState().resolveTranslation({
        messageId: 'm-other',
        targetLang: 'en',
        text: 'Other conv',
        cached: false,
      });
    });
    expect(liveRegion()?.textContent).toBe('Could not translate message');

    // Switching to another conversation with pre-settled summary/translation clears and does not announce.
    useAiResultsStore.getState().resolveSummary({
      conversationId: 'c2',
      fromSeq: 5,
      toSeq: 15,
      messageCount: 11,
      targetLang: 'en',
      summary: 'Old c2 summary',
      cached: true,
    });
    await act(async () => {
      useAiResultsStore.getState().startSummary('c1', 1, 20, 'en');
    });
    await renderWithProviders(
      createElement(AiLiveRegionHarness, { conversationId: 'c2', messageIds: ['m-c2'] }),
      'en',
    );
    expect(liveRegion()?.textContent).toBe('');
  });

  it('AiAssistantReply renders answer + context count, escapes XSS, hides on retraction, and preserves tap-target Retry', async () => {
    useAiResultsStore.getState().resolveAsk({
      messageId: 'm1',
      conversationId: 'c1',
      targetLang: 'en',
      answer: 'Deadline is Friday <script>alert(1)</script>',
      contextCount: 4,
      cached: true,
    });

    const el = await renderWithProviders(
      createElement(AiAssistantReply, { message: sampleMessage, isMine: false }),
      'en',
    );
    const html = el.innerHTML;
    expect(html).toContain('@ottAI reply');
    expect(html).toContain('AI-generated');
    expect(html).toContain('Cached');
    expect(html).toContain('With 4 context messages');
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
    expect(html).not.toContain('<script>');
    expect(html).not.toContain('<p class="whitespace-pre-wrap');

    // Retracted message hides the assistant reply immediately.
    const retractedEl = await renderWithProviders(
      createElement(AiAssistantReply, {
        message: { ...sampleMessage, retractedAt: '2026-11-18T00:01:00.000Z', body: '' },
        isMine: false,
      }),
      'en',
    );
    expect(retractedEl.innerHTML).toBe('');

    // Error state Retry button keeps 44px touch target classes.
    useAiResultsStore.getState().failAsk('m1', 'en', {
      code: 'UNAVAILABLE',
      message: 'down',
      status: 503,
    });
    const errEl = await renderWithProviders(
      createElement(AiAssistantReply, { message: sampleMessage, isMine: false }),
      'en',
    );
    const retryButton = [...errEl.querySelectorAll('button')].find((btn) => btn.textContent === 'Retry');
    expect(retryButton).toBeDefined();
    expect(retryButton?.className).toContain('tap-target');
    expect(retryButton?.className).toContain('pointer-fine:min-h-8');
  });

  it('AiConsentDialog consents with smart_reply and runs askAi on Agree for kind ask', async () => {
    mockState.acceptConsent.mockResolvedValue({ ok: true, value: { consented: true } });
    mockState.askAi.mockResolvedValue({
      ok: true,
      value: {
        messageId: 'm1',
        conversationId: 'c1',
        targetLang: 'en',
        answer: 'Confirmed answer',
        contextCount: 2,
        cached: false,
      },
    });

    useAiResultsStore.getState().openConsentPrompt({
      kind: 'ask',
      messageId: 'm1',
      conversationId: 'c1',
      targetLang: 'en',
    });

    const el = await renderWithProviders(createElement(AiConsentDialog), 'en');
    expect(el.innerHTML).toContain('AI Data Processing Notice');
    const agreeButton = [...el.querySelectorAll('button')].find((btn) => btn.textContent === 'I Agree');
    expect(agreeButton).toBeDefined();

    await act(async () => {
      agreeButton?.click();
    });

    expect(mockState.acceptConsent).toHaveBeenCalledWith('smart_reply');
    expect(mockState.askAi).toHaveBeenCalledWith({
      messageId: 'm1',
      conversationId: 'c1',
      targetLang: 'en',
    });
    expect(useAiResultsStore.getState().asksByMessage['m1']?.results['en']?.answer).toBe('Confirmed answer');
  });

  it('useAiAssistant prompts consent when missing and invalidates status on 403/503', async () => {
    let hookApi: ReturnType<typeof useAiAssistant> | null = null;
    function AssistantHarness() {
      hookApi = useAiAssistant();
      return null;
    }

    mockState.smartReplyConsent = false;
    await renderWithProviders(createElement(AssistantHarness), 'vi');
    await act(async () => {
      hookApi?.requestAsk('m-new', 'c1', 'vi');
    });
    expect(mockState.askAi).not.toHaveBeenCalled();
    expect(useAiResultsStore.getState().pendingConsent).toEqual({
      kind: 'ask',
      messageId: 'm-new',
      conversationId: 'c1',
      targetLang: 'vi',
    });

    useAiResultsStore.getState().closeConsentPrompt();
    mockState.smartReplyConsent = true;
    mockState.askAi.mockResolvedValueOnce({
      ok: false,
      error: { code: 'FORBIDDEN', message: 'User consent required', status: 403 },
    });
    await renderWithProviders(createElement(AssistantHarness), 'vi');
    await act(async () => {
      hookApi?.requestAsk('m-new', 'c1', 'vi');
    });
    expect(mockState.invalidateStatus).toHaveBeenCalledTimes(1);
    expect(useAiResultsStore.getState().pendingConsent).toEqual({
      kind: 'ask',
      messageId: 'm-new',
      conversationId: 'c1',
      targetLang: 'vi',
    });

    mockState.askAi.mockResolvedValueOnce({
      ok: false,
      error: { code: 'UNAVAILABLE', message: 'Kill switch', status: 503 },
    });
    await act(async () => {
      await hookApi?.runAsk('m-503', 'c1', 'vi');
    });
    expect(mockState.invalidateStatus).toHaveBeenCalledTimes(2);
  });

  it('MentionPicker renders @ottAI candidate with AI badge and suggestion hint', async () => {
    const onPick = vi.fn();
    const el = await renderWithProviders(
      createElement(MentionPicker, {
        candidates: [{ userId: OTT_AI_PICKER_ID, displayName: 'ottAI' }],
        activeId: OTT_AI_PICKER_ID,
        onPick,
        onHover: vi.fn(),
      }),
      'vi',
    );
    expect(el.innerHTML).toContain('@ottAI');
    expect(el.innerHTML).toContain('Hỏi trợ lý AI trong cuộc trò chuyện này');
    const opt = el.querySelector('[role="option"]');
    await act(async () => {
      opt?.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
    });
    expect(onPick).toHaveBeenCalledWith({ userId: OTT_AI_PICKER_ID, displayName: 'ottAI' });
  });
});
