/**
 * Contract for AI gateway service.
 * Hard Rule 14: API types are defined once in contract/api/ and imported by callers.
 */
import type { AppError, Result } from '@ott/kernel';

export const AI_FEATURES = [
  'moderation',
  'smart_reply',
  'summarize',
  'translate',
  'embedding',
  'transcription',
] as const;
export type AiFeature = (typeof AI_FEATURES)[number];

export const AI_PROVIDERS = ['openai', 'google'] as const;
export type AiProvider = (typeof AI_PROVIDERS)[number];

export const SSM_AI_KILL_SWITCH_PREFIX = '/ott-chat';
export const ssmAiKillSwitchParam = (env: string, feature: AiFeature): string =>
  `/ott-chat/${env}/ai-kill-switch-${feature}`;

export const ssmAiGlobalKillSwitchParam = (env: string): string => `/ott-chat/${env}/ai-kill-switch-global`;

export const ssmAiApiKeyParam = (env: string, provider: AiProvider): string =>
  `/ott-chat/${env}/ai-provider-${provider}-api-key`;

// ── Moderation DTOs ──
export interface ModerateRequest {
  readonly content: string;
  readonly callerUserId: string;
  readonly idempotencyKey: string;
}

export interface ModerationCategoryScores {
  readonly sexual?: number | undefined;
  readonly hate?: number | undefined;
  readonly harassment?: number | undefined;
  readonly selfHarm?: number | undefined;
  readonly sexualMinors?: number | undefined;
  readonly hateThreatening?: number | undefined;
  readonly violenceGraphic?: number | undefined;
  readonly violence?: number | undefined;
  readonly illicit?: number | undefined;
  readonly illicitViolent?: number | undefined;
}

export interface ModerateResponse {
  readonly flagged: boolean;
  readonly categories: readonly string[];
  readonly categoryScores: ModerationCategoryScores;
  readonly provider: AiProvider;
  readonly model: string;
  readonly cached: boolean;
}

// ── Text Generation (Smart Reply / Summarize / Translate) DTOs ──
export interface TextGenerateRequest {
  readonly feature: 'smart_reply' | 'summarize' | 'translate';
  readonly prompt: string;
  readonly systemPrompt?: string;
  readonly callerUserId: string;
  readonly idempotencyKey: string;
  readonly maxTokens?: number;
  readonly temperature?: number;
}

export interface TextGenerateResponse {
  readonly text: string;
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly provider: AiProvider;
  readonly model: string;
  readonly cached: boolean;
}

// ── Embedding DTOs ──
export interface EmbedRequest {
  readonly input: string | readonly string[];
  readonly callerUserId: string;
  readonly idempotencyKey: string;
}

export interface EmbedResponse {
  readonly embeddings: readonly (readonly number[])[];
  readonly totalTokens: number;
  readonly provider: AiProvider;
  readonly model: string;
}

// ── Transcription DTOs (Deferred via Rule 10, contract reserved) ──
export interface TranscribeRequest {
  readonly audioUrl: string;
  readonly callerUserId: string;
  readonly idempotencyKey: string;
  readonly language?: string;
}

export interface TranscribeResponse {
  readonly text: string;
  readonly durationSeconds?: number;
  readonly provider: AiProvider;
  readonly model: string;
}

// ── Consent DTOs ──
export const AI_PRIVACY_NOTICE_VERSION = '2026-11-15';
export const CURRENT_PRIVACY_NOTICE_VERSION = AI_PRIVACY_NOTICE_VERSION;

export const AI_PRIVACY_NOTICE_TEXT = {
  en: 'To use AI features (message translation, conversation summary, smart reply, audio transcription, message search), selected text or audio is processed by a third-party AI provider (OpenAI or Google Gemini, outside the Singapore region) under our strict data privacy policy. Your credentials, personal profile, contacts, and unselected messages are never sent to external AI providers.',
  vi: 'Để sử dụng các tính năng AI (dịch tin nhắn, tóm tắt cuộc trò chuyện, trả lời thông minh, chuyển giọng nói thành văn bản, tìm kiếm tin nhắn), nội dung được bạn chọn sẽ được xử lý bởi nhà cung cấp AI bên thứ ba (OpenAI hoặc Google Gemini, bên ngoài khu vực Singapore) theo chính sách bảo mật dữ liệu nghiêm ngặt. Thông tin xác thực, hồ sơ cá nhân, danh bạ và các tin nhắn không được chọn sẽ không bao giờ được gửi tới các nhà cung cấp AI bên thứ ba.',
} as const;

export interface RecordConsentRequest {
  readonly userId: string;
  readonly feature: AiFeature;
  readonly provider: AiProvider;
  readonly noticeVersion: string;
  readonly consented: boolean;
}

export interface RecordConsentResponse {
  readonly userId: string;
  readonly feature: AiFeature;
  readonly provider: AiProvider;
  readonly noticeVersion: string;
  readonly consented: boolean;
  readonly recordedAt: string;
}

export interface CheckConsentRequest {
  readonly userId: string;
  readonly feature: AiFeature;
  readonly provider: AiProvider;
}

export interface CheckConsentResponse {
  readonly hasConsent: boolean;
  readonly noticeVersion?: string | undefined;
  readonly consentedAt?: string | undefined;
}

// ── AI Status DTOs ──
export interface AiFeatureStatusDto {
  readonly enabled: boolean;
  readonly hasConsent: boolean;
}

export interface AiStatusResponse {
  readonly summarize: AiFeatureStatusDto;
  readonly translate: AiFeatureStatusDto;
  readonly smartReply: AiFeatureStatusDto;
  readonly noticeVersion: string;
}

// ── Cross-Service Caller Port Contracts (D-142) ──
export interface ModerationVerdict {
  readonly flagged: boolean;
  readonly categories: readonly string[];
  readonly categoryScores?: Readonly<Record<string, number>> | undefined;
}

export interface ModerationPort {
  checkContent(
    content: string,
    callerUserId: string,
    idempotencyKey: string,
  ): Promise<Result<ModerationVerdict, AppError>>;
}

export interface TextModelPort {
  generate(
    feature: 'smart_reply' | 'summarize' | 'translate',
    prompt: string,
    callerUserId: string,
    idempotencyKey: string,
    options?: { systemPrompt?: string; maxTokens?: number; temperature?: number },
  ): Promise<Result<TextGenerateResponse, AppError>>;
}

export interface EmbeddingPort {
  embed(
    text: string,
    callerUserId: string,
    idempotencyKey: string,
  ): Promise<Result<readonly number[], AppError>>;
}

export interface TranscriptionPort {
  transcribe(
    audioUrl: string,
    callerUserId: string,
    idempotencyKey: string,
  ): Promise<Result<string, AppError>>;
}
