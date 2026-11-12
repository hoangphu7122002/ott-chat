import { err, forbidden, invalid, ok, type AppError, type Result } from '@ott/kernel';
import type { SummarizeConversationResponse } from '@chat/contract/api/ai.js';
import {
  buildSummarizePrompt,
  MAX_SUMMARIZE_RANGE,
  parseTargetLang,
  validateSummarizeRange,
} from '@chat/domain/ai-text.js';
import { isDeleted as isMembershipDeleted } from '@chat/domain/membership.js';
import { isDeleted, isRetracted } from '@chat/domain/message.js';
import type { AiTextPort, MembershipRepository, MessageRepository } from './ports.js';

export interface SummarizeConversationPorts {
  readonly memberships: MembershipRepository;
  readonly messages: MessageRepository;
  readonly aiText: AiTextPort;
  readonly newId: () => string;
}

export interface SummarizeConversationInput {
  readonly callerId: string;
  readonly conversationId: string;
  readonly fromSeq: number;
  readonly toSeq: number;
  readonly targetLang?: string;
}

/**
 * FR-10.3, D-143 — summarize a bounded range [fromSeq, toSeq] of a conversation.
 *
 * Enforces membership and joinedAtSeq floor on chat's own DB, filters out deleted,
 * retracted, system, and attachment messages, and anonymizes speakers to Speaker 1..N
 * before invoking the AI Gateway.
 */
export async function summarizeConversation(
  ports: SummarizeConversationPorts,
  input: SummarizeConversationInput,
): Promise<Result<SummarizeConversationResponse, AppError>> {
  const lang = parseTargetLang(input.targetLang ?? 'vi');
  if (!lang.ok) return lang;

  const membershipRes = await ports.memberships.find(input.conversationId, input.callerId);
  if (!membershipRes.ok) return membershipRes;
  const membership = membershipRes.value;
  if (membership === null || isMembershipDeleted(membership)) {
    return err(forbidden('not a member of this conversation'));
  }

  const range = validateSummarizeRange(input.fromSeq, input.toSeq, membership.joinedAtSeq);
  if (!range.ok) return range;

  const msgsRes = await ports.messages.listInRange(
    input.conversationId,
    range.value.fromSeq,
    range.value.toSeq,
    membership.joinedAtSeq,
    MAX_SUMMARIZE_RANGE + 1,
  );
  if (!msgsRes.ok) return msgsRes;

  const eligible = msgsRes.value.filter(
    (m) => !isDeleted(m) && !isRetracted(m) && m.kind.value === 'text' && m.body.trim().length > 0,
  );
  if (eligible.length === 0) {
    return err(invalid('no text messages available to summarize in this range'));
  }
  if (eligible.length > MAX_SUMMARIZE_RANGE) {
    return err(invalid(`cannot summarize more than ${MAX_SUMMARIZE_RANGE} messages at once`));
  }

  const { systemPrompt, userPrompt, includedCount, truncated } = buildSummarizePrompt(eligible, lang.value);
  if (includedCount === 0) {
    return err(invalid('no text messages available to summarize in this range'));
  }

  const aiRes = await ports.aiText.generate('summarize', userPrompt, input.callerId, ports.newId(), {
    systemPrompt,
    maxTokens: 800,
    temperature: 0.1,
  });
  if (!aiRes.ok) return aiRes;

  return ok({
    conversationId: input.conversationId,
    fromSeq: range.value.fromSeq,
    toSeq: range.value.toSeq,
    messageCount: includedCount,
    targetLang: lang.value,
    summary: aiRes.value.text,
    cached: aiRes.value.cached,
    ...(truncated ? { truncated: true } : {}),
  });
}
