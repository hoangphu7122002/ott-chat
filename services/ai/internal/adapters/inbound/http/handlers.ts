import { invalid } from '@ott/kernel';
import {
  authenticate,
  checkServiceToken,
  errorResponse,
  okResponse,
  serviceTokenRejected,
  type HttpRequest,
  type HttpResponse,
} from '@ott/platform/http';
import {
  AI_PRIVACY_NOTICE_VERSION,
  type EmbedRequest,
  type ModerateRequest,
  type TextGenerateRequest,
  type TranscribeRequest,
} from '@ai/contract/api/ai.js';
import { isAiFeature, isAiProvider } from '@ai/domain/index.js';
import {
  checkAiStatus,
  checkConsent,
  executeEmbedding,
  executeModeration,
  executeText,
  executeTranscription,
  recordConsent,
} from '@ai/application/index.js';
import type { AiDeps } from './types.js';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function requireServiceAuth(deps: AiDeps, request: HttpRequest): HttpResponse | undefined {
  if (checkServiceToken(request, deps.serviceToken) !== 'service') {
    return errorResponse(serviceTokenRejected());
  }
  return undefined;
}

export async function postModerate(deps: AiDeps, request: HttpRequest): Promise<HttpResponse> {
  const denied = requireServiceAuth(deps, request);
  if (denied) return denied;

  if (!isRecord(request.body)) {
    return errorResponse(invalid('request body must be a JSON object'));
  }

  const { content, callerUserId, idempotencyKey } = request.body;
  if (
    typeof content !== 'string' ||
    content.length === 0 ||
    typeof callerUserId !== 'string' ||
    callerUserId.length === 0 ||
    typeof idempotencyKey !== 'string' ||
    idempotencyKey.length === 0
  ) {
    return errorResponse(invalid('content, callerUserId, and idempotencyKey are required non-empty strings'));
  }

  const dto: ModerateRequest = { content, callerUserId, idempotencyKey };
  const result = await executeModeration(deps, dto);
  return result.ok ? okResponse(result.value) : errorResponse(result.error);
}

export async function postGenerate(deps: AiDeps, request: HttpRequest): Promise<HttpResponse> {
  const denied = requireServiceAuth(deps, request);
  if (denied) return denied;

  if (!isRecord(request.body)) {
    return errorResponse(invalid('request body must be a JSON object'));
  }

  const { feature, prompt, systemPrompt, callerUserId, idempotencyKey, maxTokens, temperature } =
    request.body;
  if (
    (feature !== 'smart_reply' && feature !== 'summarize' && feature !== 'translate') ||
    typeof prompt !== 'string' ||
    prompt.length === 0 ||
    typeof callerUserId !== 'string' ||
    callerUserId.length === 0 ||
    typeof idempotencyKey !== 'string' ||
    idempotencyKey.length === 0
  ) {
    return errorResponse(
      invalid('feature, prompt, callerUserId, and idempotencyKey are required and must be valid'),
    );
  }

  if (systemPrompt !== undefined && typeof systemPrompt !== 'string') {
    return errorResponse(invalid('systemPrompt must be a string when provided'));
  }
  if (maxTokens !== undefined && (typeof maxTokens !== 'number' || maxTokens <= 0)) {
    return errorResponse(invalid('maxTokens must be a positive number when provided'));
  }
  if (temperature !== undefined && typeof temperature !== 'number') {
    return errorResponse(invalid('temperature must be a number when provided'));
  }

  const dto: TextGenerateRequest = {
    feature,
    prompt,
    ...(systemPrompt !== undefined ? { systemPrompt } : {}),
    callerUserId,
    idempotencyKey,
    ...(maxTokens !== undefined ? { maxTokens } : {}),
    ...(temperature !== undefined ? { temperature } : {}),
  };

  const result = await executeText(deps, dto);
  return result.ok ? okResponse(result.value) : errorResponse(result.error);
}

function parseEmbedInput(value: unknown): string | readonly string[] | undefined {
  if (typeof value === 'string') {
    return value.length > 0 ? value : undefined;
  }
  if (!Array.isArray(value) || value.length === 0) {
    return undefined;
  }
  const items: string[] = [];
  for (let i = 0; i < value.length; i++) {
    const item: unknown = value[i];
    if (typeof item !== 'string' || item.length === 0) {
      return undefined;
    }
    items.push(item);
  }
  return items;
}

export async function postEmbed(deps: AiDeps, request: HttpRequest): Promise<HttpResponse> {
  const denied = requireServiceAuth(deps, request);
  if (denied) return denied;

  if (!isRecord(request.body)) {
    return errorResponse(invalid('request body must be a JSON object'));
  }

  const { input, callerUserId, idempotencyKey } = request.body;
  const parsedInput = parseEmbedInput(input);

  if (
    parsedInput === undefined ||
    typeof callerUserId !== 'string' ||
    callerUserId.length === 0 ||
    typeof idempotencyKey !== 'string' ||
    idempotencyKey.length === 0
  ) {
    return errorResponse(invalid('input, callerUserId, and idempotencyKey are required'));
  }

  const dto: EmbedRequest = {
    input: parsedInput,
    callerUserId,
    idempotencyKey,
  };

  const result = await executeEmbedding(deps, dto);
  return result.ok ? okResponse(result.value) : errorResponse(result.error);
}

export async function postTranscribe(deps: AiDeps, request: HttpRequest): Promise<HttpResponse> {
  const denied = requireServiceAuth(deps, request);
  if (denied) return denied;

  if (!isRecord(request.body)) {
    return errorResponse(invalid('request body must be a JSON object'));
  }

  const { audioUrl, callerUserId, idempotencyKey, language } = request.body;
  if (
    typeof audioUrl !== 'string' ||
    audioUrl.length === 0 ||
    typeof callerUserId !== 'string' ||
    callerUserId.length === 0 ||
    typeof idempotencyKey !== 'string' ||
    idempotencyKey.length === 0
  ) {
    return errorResponse(invalid('audioUrl, callerUserId, and idempotencyKey are required'));
  }

  if (language !== undefined && typeof language !== 'string') {
    return errorResponse(invalid('language must be a string when provided'));
  }

  const dto: TranscribeRequest = {
    audioUrl,
    callerUserId,
    idempotencyKey,
    ...(language !== undefined ? { language } : {}),
  };

  const result = await executeTranscription(deps, dto);
  return result.ok ? okResponse(result.value) : errorResponse(result.error);
}

export async function getConsent(deps: AiDeps, request: HttpRequest): Promise<HttpResponse> {
  const caller = await authenticate(request, deps.verifyAccessToken);
  if (!caller.ok) return errorResponse(caller.error);

  const feature = request.query['feature'];
  const provider = request.query['provider'] ?? deps.provider ?? 'openai';

  if (typeof feature !== 'string' || !isAiFeature(feature)) {
    return errorResponse(invalid('valid feature query parameter is required'));
  }
  if (typeof provider !== 'string' || !isAiProvider(provider)) {
    return errorResponse(invalid('valid provider query parameter is required'));
  }

  const result = await checkConsent(deps, {
    userId: caller.value.userId,
    feature,
    provider,
  });

  return result.ok ? okResponse(result.value) : errorResponse(result.error);
}

export async function postConsent(deps: AiDeps, request: HttpRequest): Promise<HttpResponse> {
  const caller = await authenticate(request, deps.verifyAccessToken);
  if (!caller.ok) return errorResponse(caller.error);

  if (!isRecord(request.body)) {
    return errorResponse(invalid('request body must be a JSON object'));
  }

  const {
    feature,
    provider = deps.provider ?? 'openai',
    noticeVersion = AI_PRIVACY_NOTICE_VERSION,
    consented,
  } = request.body;

  if (typeof feature !== 'string' || !isAiFeature(feature)) {
    return errorResponse(invalid('valid feature is required'));
  }
  if (typeof provider !== 'string' || !isAiProvider(provider)) {
    return errorResponse(invalid('valid provider is required'));
  }
  if (typeof noticeVersion !== 'string' || noticeVersion.length === 0) {
    return errorResponse(invalid('valid noticeVersion is required'));
  }
  if (typeof consented !== 'boolean') {
    return errorResponse(invalid('consented boolean is required'));
  }

  const result = await recordConsent(deps, {
    userId: caller.value.userId,
    feature,
    provider,
    noticeVersion,
    consented,
  });

  return result.ok ? okResponse(result.value) : errorResponse(result.error);
}

export async function getAiStatus(deps: AiDeps, request: HttpRequest): Promise<HttpResponse> {
  const caller = await authenticate(request, deps.verifyAccessToken);
  if (!caller.ok) return errorResponse(caller.error);

  const result = await checkAiStatus(deps, caller.value.userId);
  return result.ok ? okResponse(result.value) : errorResponse(result.error);
}
