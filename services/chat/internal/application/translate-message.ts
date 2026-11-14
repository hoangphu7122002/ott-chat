import {
  appError,
  err,
  ErrorCode,
  forbidden,
  invalid,
  notFound,
  ok,
  type AppError,
  type Result,
} from '@ott/kernel';
import type { TranslateMessageResponse } from '@chat/contract/api/ai.js';
import {
  buildTranslatePrompt,
  isLikelyTargetLanguage,
  parseTargetLang,
  validateTranslateLength,
} from '@chat/domain/ai-text.js';
import { isDeleted as isMembershipDeleted } from '@chat/domain/membership.js';
import { isDeleted, isRetracted } from '@chat/domain/message.js';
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
  const membershipRes = await ports.memberships.find(input.conversationId, input.callerId);
  if (!membershipRes.ok) return membershipRes;
  const membership = membershipRes.value;
  if (membership === null || isMembershipDeleted(membership)) {
    return err(forbidden('not a member of this conversation'));
  }

  const messageRes = await ports.messages.findById(input.messageId);
  if (!messageRes.ok) return messageRes;
  const message = messageRes.value;

  if (isDeleted(message) || message.conversationId !== input.conversationId) {
    return err(notFound('message'));
  }

  if (message.seq <= membership.joinedAtSeq) {
    return err(forbidden('cannot translate messages sent before you joined'));
  }

  if (isRetracted(message)) {
    return err(appError(ErrorCode.Conflict, 'retracted messages cannot be translated'));
  }
  if (message.kind.value !== 'text') {
    return err(invalid('only text messages can be translated'));
  }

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
