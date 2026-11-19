import { ok, type AppError, type Result } from '@ott/kernel';
import type { TranslateMessageResponse } from '@chat/contract/api/ai.js';
import {
  buildTranslatePrompt,
  isLikelyTargetLanguage,
  parseTargetLang,
  validateTranslateLength,
} from '@chat/domain/ai-text.js';
import { authorizeTextMessageForAi } from './ai-guards.js';
import type { AiTextPort, MembershipRepository, MessageRepository } from './ports.js';

export interface TranslateMessagePorts {
  readonly memberships: MembershipRepository;
  readonly messages: MessageRepository;
  readonly aiText: AiTextPort;
  readonly newId: () => string;
}

export interface TranslateMessageInput {
  readonly callerId: string;
  readonly messageId: string;
  readonly conversationId: string;
  readonly targetLang: string;
}

/**
 * FR-10.2, D-143 — translate a single text message on demand into 'vi' or 'en'.
 *
 * Enforces membership + joinedAtSeq before exposing message validity/state to
 * prevent cross-conversation probing, rejects retracted/non-text messages, and
 * skips redundant AI calls when the text is clearly in the target language.
 */
export async function translateMessage(
  ports: TranslateMessagePorts,
  input: TranslateMessageInput,
): Promise<Result<TranslateMessageResponse, AppError>> {
  const lang = parseTargetLang(input.targetLang);
  if (!lang.ok) return lang;

  // Rule 12: verify membership in the target conversation first so non-members
  // cannot probe whether any messageId exists across conversations.
  const authRes = await authorizeTextMessageForAi(ports, input, 'translate');
  if (!authRes.ok) return authRes;
  const { message } = authRes.value;

  const validated = validateTranslateLength(message.body);
  if (!validated.ok) return validated;

  if (isLikelyTargetLanguage(validated.value, lang.value)) {
    return ok({
      messageId: message.id,
      targetLang: lang.value,
      text: validated.value,
      cached: false,
      skipped: true,
    });
  }

  const { systemPrompt, userPrompt } = buildTranslatePrompt(validated.value, lang.value);
  const aiRes = await ports.aiText.generate('translate', userPrompt, input.callerId, ports.newId(), {
    systemPrompt,
    maxTokens: 2048,
    temperature: 0.1,
  });
  if (!aiRes.ok) return aiRes;

  return ok({
    messageId: message.id,
    targetLang: lang.value,
    text: aiRes.value.text,
    cached: aiRes.value.cached,
  });
}
