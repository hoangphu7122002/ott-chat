import { describe, expect, it, vi } from 'vitest';
import type { GenerateContentResponse } from '@google/genai/web';
import { ErrorCode, type AppError, type Result } from '@ott/kernel';
import type { GoogleGenAiExecutor, GoogleGenAiSdkClient } from '@ai/adapters/outbound/google/executor.js';
import { createGoogleTextAdapter } from '@ai/adapters/outbound/google/text-adapter.js';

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

describe('createGoogleTextAdapter', () => {
  it('forwards model, contents, systemInstruction, maxOutputTokens, temperature and extracts usageMetadata', async () => {
    const { executor, generateContent } = makeExecutor({
      text: '  Tóm tắt hội thoại  ',
      modelVersion: 'gemini-2.5-flash-001',
      usageMetadata: {
        promptTokenCount: 42,
        candidatesTokenCount: 15,
      },
    });

    const adapter = createGoogleTextAdapter(executor);
    const res = await adapter.generateText({
      prompt: 'Hello world',
      systemPrompt: 'Summarize concisely',
      maxTokens: 512,
      temperature: 0.1,
    });

    expect(res).toEqual({
      ok: true,
      value: {
        text: 'Tóm tắt hội thoại',
        inputTokens: 42,
        outputTokens: 15,
        model: 'gemini-2.5-flash-001',
      },
    });
    expect(generateContent).toHaveBeenCalledWith({
      model: 'gemini-2.5-flash',
      contents: 'Hello world',
      config: {
        systemInstruction: 'Summarize concisely',
        maxOutputTokens: 512,
        temperature: 0.1,
      },
    });
  });

  it('defaults temperature to 0.2, maxOutputTokens to 256, and falls back to configured model', async () => {
    const { executor, generateContent } = makeExecutor({
      text: 'Xin chào',
    });

    const adapter = createGoogleTextAdapter(executor, 'gemini-2.5-flash');
    const res = await adapter.generateText({ prompt: 'Hi' });

    expect(res).toEqual({
      ok: true,
      value: {
        text: 'Xin chào',
        inputTokens: 0,
        outputTokens: 0,
        model: 'gemini-2.5-flash',
      },
    });
    expect(generateContent).toHaveBeenCalledWith({
      model: 'gemini-2.5-flash',
      contents: 'Hi',
      config: {
        maxOutputTokens: 256,
        temperature: 0.2,
      },
    });
  });

  it('returns UNAVAILABLE when response.text is missing or whitespace', async () => {
    for (const rawText of [undefined, '', '   ']) {
      const { executor } = makeExecutor(rawText === undefined ? {} : { text: rawText });
      const adapter = createGoogleTextAdapter(executor);
      const res = await adapter.generateText({ prompt: 'Hi' });
      expect(res.ok).toBe(false);
      if (!res.ok) {
        expect(res.error.code).toBe(ErrorCode.Unavailable);
      }
    }
  });
});
