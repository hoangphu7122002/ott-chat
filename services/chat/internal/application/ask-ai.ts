import { ok, type AppError, type Result } from '@ott/kernel';
import type { AskAiResponse } from '@chat/contract/api/ai.js';
import {
  buildAskAiPrompt,
  extractAiMentionQuestion,
  MAX_ASK_CONTEXT_MESSAGES,
  MAX_ASK_HISTORY_FETCH,
  parseTargetLang,
} from '@chat/domain/ai-text.js';
import { isDeleted, isRetracted } from '@chat/domain/message.js';
import { authorizeTextMessageForAi } from './ai-guards.js';
import type { AiTextPort, MembershipRepository, MessageRepository } from './ports.js';

export interface AskAiPorts {
  readonly memberships: MembershipRepository;
  readonly messages: MessageRepository;
  readonly aiText: AiTextPort;
  readonly newId: () => string;
}

export interface AskAiInput {
  readonly callerId: string;
  readonly messageId: string;
  readonly conversationId: string;
  readonly targetLang?: string;
}

/**
 * FR-10.4, UC-19, D-156 — answer an `@ottAI <question>` message using up to 20 preceding
 * live text messages as anonymized context.
 *
 * Enforces membership and `joinedAtSeq` floor on `chat`'s own DB (Rule 12), uses `historyBefore`
 * to retrieve the newest preceding messages cleanly regardless of sparse global `seq` numbers,
 * and delegates to `services/ai` (`smart_reply`) without touching `sendMessage` latency (FR-4.4).
 */
export async function askAi(ports: AskAiPorts, input: AskAiInput): Promise<Result<AskAiResponse, AppError>> {
  const lang = parseTargetLang(input.targetLang ?? 'vi');
  if (!lang.ok) return lang;

  // Rule 12: verify membership in the target conversation first so non-members
  // cannot probe whether any messageId exists across conversations.
  const authRes = await authorizeTextMessageForAi(ports, input, 'ask');
  if (!authRes.ok) return authRes;
  const { membership, message } = authRes.value;

  const question = extractAiMentionQuestion(message.body);
  if (!question.ok) return question;

  const historyRes = await ports.messages.historyBefore(
    input.conversationId,
    message.seq,
    membership.joinedAtSeq,
    MAX_ASK_HISTORY_FETCH,
  );
  if (!historyRes.ok) return historyRes;

  // `historyBefore` returns newest-first (`ORDER BY seq DESC`). Filter to live
  // non-empty text messages, take the newest MAX_ASK_CONTEXT_MESSAGES, and reverse
  // into ascending chronological order for the prompt transcript.
  const contextAsc = historyRes.value
    .filter((m) => !isDeleted(m) && !isRetracted(m) && m.kind.value === 'text' && m.body.trim().length > 0)
    .slice(0, MAX_ASK_CONTEXT_MESSAGES)
    .reverse();

  const { systemPrompt, userPrompt, contextCount } = buildAskAiPrompt(
    contextAsc,
    message,
    question.value,
    lang.value,
  );

  const aiRes = await ports.aiText.generate('smart_reply', userPrompt, input.callerId, ports.newId(), {
    systemPrompt,
    maxTokens: 800,
    temperature: 0.2,
  });
  if (!aiRes.ok) return aiRes;

  return ok({
    messageId: message.id,
    conversationId: input.conversationId,
    targetLang: lang.value,
    answer: aiRes.value.text,
    contextCount,
    cached: aiRes.value.cached,
  });
}
