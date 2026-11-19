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
      modelVersion: 'gemini-3.8-flash-001',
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
        model: 'gemini-3.8-flash-001',
      },
    });
    expect(generateContent).toHaveBeenCalledWith({
      model: 'gemini-3.8-flash',
      contents: 'Hello world',
      config: {
        systemInstruction: 'Summarize concisely',
        // 512 answer + 1024 thinking headroom
        maxOutputTokens: 1536,
        temperature: 0.1,
        thinkingConfig: { thinkingLevel: 'LOW' },
      },
    });
  });

  it('settles thinking tokens as output, since Google bills them as output', async () => {
    const { executor } = makeExecutor({
      text: 'Hello',
      usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 5, thoughtsTokenCount: 120 },
    });

    const res = await createGoogleTextAdapter(executor).generateText({ prompt: 'Xin chào' });

    expect(res.ok && res.value.outputTokens).toBe(125);
  });

  it('defaults temperature to 0.2, a 256-token answer budget plus thinking headroom, and falls back to configured model', async () => {
    const { executor, generateContent } = makeExecutor({
      text: 'Xin chào',
    });

    const adapter = createGoogleTextAdapter(executor, 'gemini-3.8-flash');
    const res = await adapter.generateText({ prompt: 'Hi' });

    expect(res).toEqual({
      ok: true,
      value: {
        text: 'Xin chào',
        inputTokens: 0,
        outputTokens: 0,
        model: 'gemini-3.8-flash',
      },
    });
    expect(generateContent).toHaveBeenCalledWith({
      model: 'gemini-3.8-flash',
      contents: 'Hi',
      config: {
        // 256 answer + 1024 thinking headroom
        maxOutputTokens: 1280,
        temperature: 0.2,
        thinkingConfig: { thinkingLevel: 'LOW' },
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

  it('omits thinkingConfig for gemma-* models while preserving thinking headroom', async () => {
    const { executor, generateContent } = makeExecutor({
      text: 'Gemma answer',
      modelVersion: 'gemma-4-31b-it',
    });

    const adapter = createGoogleTextAdapter(executor, 'gemma-4-31b-it');
    const res = await adapter.generateText({ prompt: 'Hi', maxTokens: 800 });

    expect(res.ok).toBe(true);
    expect(generateContent).toHaveBeenCalledWith({
      model: 'gemma-4-31b-it',
      contents: 'Hi',
      config: {
        maxOutputTokens: 1824,
        temperature: 0.2,
      },
    });
  });
});
