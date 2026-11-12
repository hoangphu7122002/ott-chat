import { randomUUID } from 'node:crypto';
import { unavailable } from '@ott/kernel';
import { errorResponse, okResponse, type HttpRequest, type HttpResponse } from '@ott/platform/http';
import { summarizeConversation } from '@chat/application/summarize-conversation.js';
import { translateMessage } from '@chat/application/translate-message.js';
import { respondFrom, withCaller } from '@chat/adapters/inbound/http/handlers.js';
import {
  parseSummarizeConversationBody,
  parseTranslateMessageBody,
} from '@chat/adapters/inbound/http/translate/request.js';
import type { ChatDeps } from '@chat/adapters/inbound/http/types.js';

const aiNotConfiguredError = unavailable('AI features are not configured in this environment');

/** `POST /api/v1/ai/translate` — FR-10.2 on-demand message translation (D-143). */
export async function postAiTranslate(deps: ChatDeps, request: HttpRequest): Promise<HttpResponse> {
  return withCaller(deps, request, async (caller) => {
    if (deps.aiText === undefined) return errorResponse(aiNotConfiguredError);
    const parsed = parseTranslateMessageBody(request.body);
    if (!parsed.ok) return errorResponse(parsed.error);

    const result = await translateMessage(
      {
        memberships: deps.memberships,
        messages: deps.messages,
        aiText: deps.aiText,
        newId: deps.newId ?? randomUUID,
      },
      {
        callerId: caller.userId,
        messageId: parsed.value.messageId,
        targetLang: parsed.value.targetLang,
        ...(parsed.value.conversationId !== undefined ? { conversationId: parsed.value.conversationId } : {}),
      },
    );
    return respondFrom(result, (res) => okResponse(res));
  });
}

/** `POST /api/v1/ai/summarize` — FR-10.3 on-demand conversation summary (D-143). */
export async function postAiSummarize(deps: ChatDeps, request: HttpRequest): Promise<HttpResponse> {
  return withCaller(deps, request, async (caller) => {
    if (deps.aiText === undefined) return errorResponse(aiNotConfiguredError);
    const parsed = parseSummarizeConversationBody(request.body);
    if (!parsed.ok) return errorResponse(parsed.error);

    const result = await summarizeConversation(
      {
        memberships: deps.memberships,
        messages: deps.messages,
        aiText: deps.aiText,
        newId: deps.newId ?? randomUUID,
      },
      {
        callerId: caller.userId,
        conversationId: parsed.value.conversationId,
        fromSeq: parsed.value.fromSeq,
        toSeq: parsed.value.toSeq,
        ...(parsed.value.targetLang !== undefined ? { targetLang: parsed.value.targetLang } : {}),
      },
    );
    return respondFrom(result, (res) => okResponse(res));
  });
}
