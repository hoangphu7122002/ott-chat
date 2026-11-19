import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SentMessage } from '@web/modules/chat/model/types';
import { useAiResultsStore } from './aiResultsStore';

describe('useAiResultsStore (D-119 RAM-only AI results)', () => {
  beforeEach(() => {
    useAiResultsStore.getState().reset();
  });

  it('stores translations in RAM and preserves cached results across "Show original" visibility toggles', () => {
    const store = useAiResultsStore.getState();

    store.startTranslation('m1', 'vi');
    expect(useAiResultsStore.getState().translationsByMessage['m1']?.loading).toBe(true);

    store.resolveTranslation({
      messageId: 'm1',
      targetLang: 'vi',
      text: 'Xin chào',
      cached: false,
    });
    store.resolveTranslation({
      messageId: 'm1',
      targetLang: 'en',
      text: 'Hello',
      cached: true,
    });

    // Hide translation ("Show original") without discarding RAM results
    store.setTranslationVisible('m1', false);
    const hiddenState = useAiResultsStore.getState().translationsByMessage['m1'];
    expect(hiddenState?.visible).toBe(false);
    expect(hiddenState?.results['vi']?.text).toBe('Xin chào');
    expect(hiddenState?.results['en']?.text).toBe('Hello');

    // Switching back shows stored translation without resetting loading
    store.selectTranslationLang('m1', 'vi');
    const shownState = useAiResultsStore.getState().translationsByMessage['m1'];
    expect(shownState?.visible).toBe(true);
    expect(shownState?.activeLang).toBe('vi');
  });

  it('prunes translations when a message becomes retracted', () => {
    const store = useAiResultsStore.getState();
    store.resolveTranslation({
      messageId: 'm1',
      targetLang: 'vi',
      text: 'Bản dịch',
      cached: false,
    });

    const retracted: SentMessage = {
      status: 'sent',
      id: 'm1',
      conversationId: 'c1',
      senderId: 'u1',
      senderDisplayName: 'An',
      kind: 'text',
      body: '',
      clientMsgId: 'cm-1',
      seq: 1,
      createdAt: '2026-11-11T00:00:00.000Z',
      retractedAt: '2026-11-11T00:01:00.000Z',
    };

    store.pruneRetractedMessages([retracted]);
    expect(useAiResultsStore.getState().translationsByMessage['m1']).toBeUndefined();
  });

  it('keeps multi-language summaries only while (fromSeq, toSeq) matches and resets cleanly', () => {
    const store = useAiResultsStore.getState();
    store.startSummary('c1', 1, 10, 'vi');
    store.resolveSummary({
      conversationId: 'c1',
      fromSeq: 1,
      toSeq: 10,
      messageCount: 10,
      targetLang: 'vi',
      summary: 'Tóm tắt VI',
      cached: false,
    });
    store.startSummary('c1', 1, 10, 'en');
    store.resolveSummary({
      conversationId: 'c1',
      fromSeq: 1,
      toSeq: 10,
      messageCount: 10,
      targetLang: 'en',
      summary: 'Summary EN',
      cached: false,
    });
    expect(Object.keys(useAiResultsStore.getState().summariesByConversation['c1']?.results ?? {})).toEqual([
      'vi',
      'en',
    ]);

    // Different seq window clears old language tabs
    store.startSummary('c1', 11, 20, 'vi');
    expect(useAiResultsStore.getState().summariesByConversation['c1']?.results).toEqual({});

    store.dismissUnreadBanner('c1');
    store.resolveAsk({
      messageId: 'm3',
      conversationId: 'c1',
      targetLang: 'vi',
      answer: 'Trả lời từ AI',
      contextCount: 2,
      cached: false,
    });
    store.openConsentPrompt({ kind: 'translate', messageId: 'm2', conversationId: 'c1', targetLang: 'vi' });
    store.reset();

    const cleared = useAiResultsStore.getState();
    expect(cleared.translationsByMessage).toEqual({});
    expect(cleared.summariesByConversation).toEqual({});
    expect(cleared.asksByMessage).toEqual({});
    expect(cleared.dismissedUnreadByConversation).toEqual({});
    expect(cleared.pendingConsent).toBeNull();
  });

  it('stores @ottAI ask replies in RAM, switches languages/visibility, and prunes on retraction', () => {
    const store = useAiResultsStore.getState();

    store.startAsk('m-ask', 'vi');
    expect(useAiResultsStore.getState().asksByMessage['m-ask']?.loading).toBe(true);

    store.resolveAsk({
      messageId: 'm-ask',
      conversationId: 'c1',
      targetLang: 'vi',
      answer: 'Họp lúc 14h hôm nay.',
      contextCount: 3,
      cached: false,
    });
    store.resolveAsk({
      messageId: 'm-ask',
      conversationId: 'c1',
      targetLang: 'en',
      answer: 'Meeting is at 14:00 today.',
      contextCount: 3,
      cached: true,
    });

    store.setAskVisible('m-ask', false);
    expect(useAiResultsStore.getState().asksByMessage['m-ask']?.visible).toBe(false);

    store.selectAskLang('m-ask', 'vi');
    const selected = useAiResultsStore.getState().asksByMessage['m-ask'];
    expect(selected?.visible).toBe(true);
    expect(selected?.activeLang).toBe('vi');
    expect(selected?.results['vi']?.answer).toBe('Họp lúc 14h hôm nay.');
    expect(selected?.results['en']?.cached).toBe(true);

    store.failAsk('m-ask', 'en', { code: 'UNAVAILABLE', message: 'down', status: 503 });
    expect(useAiResultsStore.getState().asksByMessage['m-ask']?.error?.code).toBe('UNAVAILABLE');

    const retracted: SentMessage = {
      status: 'sent',
      id: 'm-ask',
      conversationId: 'c1',
      senderId: 'u1',
      senderDisplayName: 'An',
      kind: 'text',
      body: '',
      clientMsgId: 'cm-ask',
      seq: 2,
      createdAt: '2026-11-18T00:00:00.000Z',
      retractedAt: '2026-11-18T00:01:00.000Z',
    };
    store.pruneRetractedMessages([retracted]);
    expect(useAiResultsStore.getState().asksByMessage['m-ask']).toBeUndefined();
  });

  it('never writes AI data to localStorage', () => {
    const setItem = vi.fn();
    vi.stubGlobal('localStorage', { setItem });
    const store = useAiResultsStore.getState();
    store.resolveTranslation({
      messageId: 'm1',
      targetLang: 'vi',
      text: 'Private message content',
      cached: false,
    });
    store.resolveSummary({
      conversationId: 'c1',
      fromSeq: 1,
      toSeq: 5,
      messageCount: 5,
      targetLang: 'vi',
      summary: 'Private summary',
      cached: false,
    });
    store.resolveAsk({
      messageId: 'm-ask',
      conversationId: 'c1',
      targetLang: 'vi',
      answer: 'Private assistant reply',
      contextCount: 1,
      cached: false,
    });
    expect(setItem).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
  });
});
