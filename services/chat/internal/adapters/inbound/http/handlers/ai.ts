import { unavailable } from '@ott/kernel';
import { errorResponse, okResponse, type HttpRequest, type HttpResponse } from '@ott/platform/http';
import { askAi } from '@chat/application/ask-ai.js';
import { summarizeConversation } from '@chat/application/summarize-conversation.js';
import { translateMessage } from '@chat/application/translate-message.js';
import { respondFrom, withCaller } from '@chat/adapters/inbound/http/handlers.js';
import {
  parseAskAiBody,
  parseSummarizeConversationBody,
  parseTranslateMessageBody,
} from '@chat/adapters/inbound/http/translate/request.js';
import type { ChatDeps } from '@chat/adapters/inbound/http/types.js';

const aiNotConfiguredError = unavailable('AI features are not configured in this environment');

/** `POST /api/v1/ai/translate` — FR-10.2 on-demand message translation (D-143). */
export async function postAiTranslate(deps: ChatDeps, request: HttpRequest): Promise<HttpResponse> {
  return withCaller(deps, request, async (caller) => {
    if (deps.aiText === undefined || deps.newId === undefined) return errorResponse(aiNotConfiguredError);
    const parsed = parseTranslateMessageBody(request.body);
    if (!parsed.ok) return errorResponse(parsed.error);

    const result = await translateMessage(
      {
        memberships: deps.memberships,
        messages: deps.messages,
        aiText: deps.aiText,
        newId: deps.newId,
      },
      {
        callerId: caller.userId,
        messageId: parsed.value.messageId,
        conversationId: parsed.value.conversationId,
        targetLang: parsed.value.targetLang,
      },
    );
    return respondFrom(result, (res) => okResponse(res));
  });
}

/** `POST /api/v1/ai/summarize` — FR-10.3 on-demand conversation summary (D-143). */
export async function postAiSummarize(deps: ChatDeps, request: HttpRequest): Promise<HttpResponse> {
  return withCaller(deps, request, async (caller) => {
    if (deps.aiText === undefined || deps.newId === undefined) return errorResponse(aiNotConfiguredError);
    const parsed = parseSummarizeConversationBody(request.body);
    if (!parsed.ok) return errorResponse(parsed.error);

    const result = await summarizeConversation(
      {
        memberships: deps.memberships,
        messages: deps.messages,
        aiText: deps.aiText,
        newId: deps.newId,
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

/** `POST /api/v1/ai/ask` — FR-10.4 on-demand `@ottAI` assistant mention reply (D-156). */
export async function postAiAsk(deps: ChatDeps, request: HttpRequest): Promise<HttpResponse> {
  return withCaller(deps, request, async (caller) => {
    if (deps.aiText === undefined || deps.newId === undefined) return errorResponse(aiNotConfiguredError);
    const parsed = parseAskAiBody(request.body);
    if (!parsed.ok) return errorResponse(parsed.error);

    const result = await askAi(
      {
        memberships: deps.memberships,
        messages: deps.messages,
        aiText: deps.aiText,
        newId: deps.newId,
      },
      {
        callerId: caller.userId,
        messageId: parsed.value.messageId,
        conversationId: parsed.value.conversationId,
        ...(parsed.value.targetLang !== undefined ? { targetLang: parsed.value.targetLang } : {}),
      },
    );
    return respondFrom(result, (res) => okResponse(res));
  });
}
