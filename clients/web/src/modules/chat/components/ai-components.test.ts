// @vitest-environment happy-dom
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AI_PRIVACY_NOTICE_TEXT, AI_PRIVACY_NOTICE_VERSION } from '@ai/contract/api/ai';
import { I18nProvider } from '@web/shared/i18n';
import type { SentMessage } from '@web/modules/chat/model/types';
import { useAiResultsStore } from '@web/stores/aiResultsStore';
import { AiConsentDialog } from './AiConsentDialog';
import { MessageTranslation } from './MessageTranslation';
import { SummaryCard } from './SummaryCard';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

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
      noticeVersion: AI_PRIVACY_NOTICE_VERSION,
    },
    isLoading: false,
    acceptConsent: vi.fn(),
    invalidateStatus: vi.fn(),
  }),
}));

vi.mock('@web/modules/chat/hooks/useChatService', () => ({
  useChatService: () => ({
    translateMessage: vi.fn(),
    summarizeConversation: vi.fn(),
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
        createElement(I18nProvider, { initialLocale, children: element }),
      ),
    );
  });
  return container;
}

describe('E18 AI UI components', () => {
  beforeEach(() => {
    useAiResultsStore.getState().reset();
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
});
