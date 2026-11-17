import { describe, expect, it, vi } from 'vitest';
import { BlockedReason, type GenerateContentResponse } from '@google/genai/web';
import { ErrorCode, type AppError, type Result } from '@ott/kernel';
import type { GoogleGenAiExecutor, GoogleGenAiSdkClient } from '@ai/adapters/outbound/google/executor.js';
import { createGoogleModerationAdapter } from '@ai/adapters/outbound/google/moderation-adapter.js';

function makeExecutor(response: Partial<GenerateContentResponse>) {
  const generateContent = vi.fn(async () => response as GenerateContentResponse);
  const fakeClient: GoogleGenAiSdkClient = {
    models: {
      generateContent,
      embedContent: vi.fn(),
    },
  };
  const executor: GoogleGenAiExecutor = {
    async execute<T>(operation: (client: GoogleGenAiSdkClient) => Promise<Result<T, AppError>>) {
      return operation(fakeClient);
    },
  };
  return { executor, generateContent };
}

describe('createGoogleModerationAdapter', () => {
  it('immediately flags when promptFeedback.blockReason is present', async () => {
    const { executor } = makeExecutor({
      modelVersion: 'gemini-3.8-flash-001',
      promptFeedback: { blockReason: BlockedReason.SAFETY },
    });

    const adapter = createGoogleModerationAdapter(executor);
    const res = await adapter.moderate('unsafe text');

    expect(res).toEqual({
      ok: true,
      value: {
        flagged: true,
        categories: ['safety_blocked'],
        categoryScores: {},
        model: 'gemini-3.8-flash-001',
      },
    });
  });

  it('parses valid JSON moderation verdict and categoryScores', async () => {
    const { executor, generateContent } = makeExecutor({
      modelVersion: 'gemini-3.8-flash-001',
      text: JSON.stringify({
        flagged: true,
        categories: ['harassment'],
        categoryScores: {
          sexual: 0.01,
          hate: 0.05,
          harassment: 0.92,
          selfHarm: 0.0,
          violence: 0.1,
        },
      }),
    });

    const adapter = createGoogleModerationAdapter(executor);
    const res = await adapter.moderate('rude message');

    expect(res).toEqual({
      ok: true,
      value: {
        flagged: true,
        categories: ['harassment'],
        categoryScores: {
          sexual: 0.01,
          hate: 0.05,
          harassment: 0.92,
          selfHarm: 0.0,
          violence: 0.1,
        },
        model: 'gemini-3.8-flash-001',
      },
    });
    expect(generateContent).toHaveBeenCalledWith(
      expect.objectContaining({
        model: 'gemini-3.8-flash',
        contents: 'rude message',
        config: expect.objectContaining({
          responseMimeType: 'application/json',
          temperature: 0,
        }),
      }),
    );
  });

  it('fails closed with UNAVAILABLE on invalid JSON or malformed moderation fields', async () => {
    const badJson = createGoogleModerationAdapter(makeExecutor({ text: 'not-json' }).executor);
    const badSchema = createGoogleModerationAdapter(
      makeExecutor({
        text: JSON.stringify({ flagged: 'yes', categories: [], categoryScores: {} }),
      }).executor,
    );
    const emptyText = createGoogleModerationAdapter(makeExecutor({ text: '' }).executor);

    for (const adapter of [badJson, badSchema, emptyText]) {
      const res = await adapter.moderate('hello');
      expect(res.ok).toBe(false);
      if (!res.ok) expect(res.error.code).toBe(ErrorCode.Unavailable);
    }
  });
});
