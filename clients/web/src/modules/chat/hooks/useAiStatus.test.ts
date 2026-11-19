// @vitest-environment happy-dom
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AI_PRIVACY_NOTICE_VERSION } from '@ai/contract/api/ai';
import type { AiFeature, AiStatusResponse, RecordConsentResponse } from '@ai/contract/api/ai';
import type { ApiResult } from '@web/api';
import type { AiService, RecordAiConsentInput } from '@web/modules/chat/services/aiService';
import { aiStatusQueryKey, useAiStatus } from './useAiStatus';

Reflect.set(globalThis, 'IS_REACT_ACT_ENVIRONMENT', true);

const getStatusMock = vi.fn<() => Promise<ApiResult<AiStatusResponse>>>();
const recordConsentMock = vi.fn<(input: RecordAiConsentInput) => Promise<ApiResult<RecordConsentResponse>>>();

vi.mock('@web/modules/auth', () => ({
  useAuthContext: () => ({
    status: 'signedIn',
    user: { id: 'u1', email: 'u1@example.test', displayName: 'User 1' },
  }),
}));

vi.mock('@web/modules/chat/services', () => ({
  createAiService: (): AiService => ({
    getStatus: getStatusMock,
    recordConsent: recordConsentMock,
  }),
}));

function consentOk(
  feature: AiFeature,
  noticeVersion = AI_PRIVACY_NOTICE_VERSION,
): ApiResult<RecordConsentResponse> {
  return {
    ok: true,
    value: {
      userId: 'u1',
      feature,
      provider: 'openai',
      noticeVersion,
      consented: true,
      recordedAt: '2026-11-12T00:00:00.000Z',
    },
  };
}

function consentErr(message = 'service unavailable'): ApiResult<RecordConsentResponse> {
  return {
    ok: false,
    error: { code: 'UNAVAILABLE', message, status: 503 },
  };
}

function initialStatus(overrides: Partial<AiStatusResponse> = {}): AiStatusResponse {
  return {
    summarize: { enabled: true, hasConsent: false },
    translate: { enabled: true, hasConsent: false },
    smartReply: { enabled: true, hasConsent: false },
    noticeVersion: AI_PRIVACY_NOTICE_VERSION,
    ...overrides,
  };
}

let container: HTMLElement;
let root: Root;
let client: QueryClient;
let latestHook: ReturnType<typeof useAiStatus> | null = null;

function HookHarness() {
  latestHook = useAiStatus();
  return null;
}

async function mountHook(): Promise<ReturnType<typeof useAiStatus>> {
  await act(async () => {
    root.render(createElement(QueryClientProvider, { client }, createElement(HookHarness)));
  });
  if (latestHook === null) throw new Error('HookHarness did not render');
  return latestHook;
}

describe('useAiStatus.acceptConsent', () => {
  beforeEach(() => {
    latestHook = null;
    getStatusMock.mockReset();
    recordConsentMock.mockReset();
    client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
    });
    container.remove();
    client.clear();
  });

  it('retries sibling consent once when primary succeeds and sibling fails initially, then marks all consented', async () => {
    const seeded = initialStatus();
    client.setQueryData(aiStatusQueryKey('u1'), seeded);
    // Keep any background invalidation refetch pending so we inspect the synchronous setQueryData update cleanly.
    getStatusMock.mockImplementation(() => new Promise(() => {}));

    let summarizeAttempts = 0;
    recordConsentMock.mockImplementation(async (input) => {
      if (input.feature === 'translate') return consentOk('translate');
      if (input.feature === 'smart_reply') return consentOk('smart_reply');
      summarizeAttempts += 1;
      return summarizeAttempts === 1 ? consentErr('transient') : consentOk('summarize');
    });

    const invalidateSpy = vi.spyOn(client, 'invalidateQueries');
    const hook = await mountHook();

    let result: ApiResult<RecordConsentResponse> | undefined;
    await act(async () => {
      result = await hook.acceptConsent('translate');
    });

    expect(result?.ok).toBe(true);
    expect(recordConsentMock).toHaveBeenCalledTimes(4);
    expect(summarizeAttempts).toBe(2);
    expect(client.getQueryData<AiStatusResponse>(aiStatusQueryKey('u1'))).toEqual({
      summarize: { enabled: true, hasConsent: true },
      translate: { enabled: true, hasConsent: true },
      smartReply: { enabled: true, hasConsent: true },
      noticeVersion: AI_PRIVACY_NOTICE_VERSION,
    });
    expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: aiStatusQueryKey('u1') });
  });

  it('does not falsely set hasConsent: true for sibling when sibling fails both initial attempt and retry', async () => {
    client.setQueryData(aiStatusQueryKey('u1'), initialStatus());
    getStatusMock.mockImplementation(() => new Promise(() => {}));

    recordConsentMock.mockImplementation(async (input) => {
      if (input.feature === 'translate') return consentOk('translate');
      if (input.feature === 'smart_reply') return consentOk('smart_reply');
      return consentErr('still down');
    });

    const invalidateSpy = vi.spyOn(client, 'invalidateQueries');
    const hook = await mountHook();

    let result: ApiResult<RecordConsentResponse> | undefined;
    await act(async () => {
      result = await hook.acceptConsent('translate');
    });

    expect(result?.ok).toBe(true);
    expect(recordConsentMock).toHaveBeenCalledTimes(4);
    expect(client.getQueryData<AiStatusResponse>(aiStatusQueryKey('u1'))).toEqual({
      summarize: { enabled: true, hasConsent: false },
      translate: { enabled: true, hasConsent: true },
      smartReply: { enabled: true, hasConsent: true },
      noticeVersion: AI_PRIVACY_NOTICE_VERSION,
    });
    expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: aiStatusQueryKey('u1') });
  });

  it('updates cache only for siblings and still invalidates when primary fails and siblings succeed', async () => {
    client.setQueryData(aiStatusQueryKey('u1'), initialStatus());
    getStatusMock.mockImplementation(() => new Promise(() => {}));

    recordConsentMock.mockImplementation(async (input) => {
      if (input.feature === 'translate') return consentErr('primary failed');
      return consentOk(input.feature);
    });

    const invalidateSpy = vi.spyOn(client, 'invalidateQueries');
    const hook = await mountHook();

    let result: ApiResult<RecordConsentResponse> | undefined;
    await act(async () => {
      result = await hook.acceptConsent('translate');
    });

    expect(result?.ok).toBe(false);
    expect(recordConsentMock).toHaveBeenCalledTimes(3);
    expect(client.getQueryData<AiStatusResponse>(aiStatusQueryKey('u1'))).toEqual({
      summarize: { enabled: true, hasConsent: true },
      translate: { enabled: true, hasConsent: false },
      smartReply: { enabled: true, hasConsent: true },
      noticeVersion: AI_PRIVACY_NOTICE_VERSION,
    });
    expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: aiStatusQueryKey('u1') });
  });

  it('does not fabricate cache data and still invalidates when all fail', async () => {
    getStatusMock.mockImplementation(() => new Promise(() => {}));
    recordConsentMock.mockResolvedValue(consentErr('all failed'));

    const invalidateSpy = vi.spyOn(client, 'invalidateQueries');
    const hook = await mountHook();

    let result: ApiResult<RecordConsentResponse> | undefined;
    await act(async () => {
      result = await hook.acceptConsent('summarize');
    });

    expect(result?.ok).toBe(false);
    expect(recordConsentMock).toHaveBeenCalledTimes(3);
    expect(client.getQueryData<AiStatusResponse>(aiStatusQueryKey('u1'))).toBeUndefined();
    expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: aiStatusQueryKey('u1') });
  });
});
