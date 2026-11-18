/**
 * Wire contracts for on-demand AI features served by the chat service (FR-10.2, FR-10.3, FR-10.4, D-143, D-144).
 * Defined once in contract/api and imported across service and client (D-68).
 */

export const OTT_AI_HANDLE = '@ottAI';

export interface TranslateMessageRequest {
  readonly messageId: string;
  readonly conversationId: string;
  readonly targetLang: 'vi' | 'en';
}

export interface TranslateMessageResponse {
  readonly messageId: string;
  readonly targetLang: 'vi' | 'en';
  readonly text: string;
  readonly cached: boolean;
  readonly skipped?: boolean;
}

export interface SummarizeConversationRequest {
  readonly conversationId: string;
  readonly fromSeq: number;
  readonly toSeq: number;
  readonly targetLang?: 'vi' | 'en';
}

export interface SummarizeConversationResponse {
  readonly conversationId: string;
  readonly fromSeq: number;
  readonly toSeq: number;
  readonly messageCount: number;
  readonly targetLang: 'vi' | 'en';
  readonly summary: string;
  readonly cached: boolean;
  readonly truncated?: boolean;
}

export interface AskAiRequest {
  readonly messageId: string;
  readonly conversationId: string;
  readonly targetLang?: 'vi' | 'en';
}

export interface AskAiResponse {
  readonly messageId: string;
  readonly conversationId: string;
  readonly targetLang: 'vi' | 'en';
  readonly answer: string;
  readonly contextCount: number;
  readonly cached: boolean;
}
