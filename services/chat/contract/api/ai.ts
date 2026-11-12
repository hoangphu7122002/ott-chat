/**
 * Wire contracts for on-demand AI features served by the chat service (FR-10.2, FR-10.3, D-143).
 * Defined once in contract/api and imported across service and client (D-68).
 */

export interface TranslateMessageRequest {
  readonly messageId: string;
  readonly targetLang: 'vi' | 'en';
  /** Optional conversation hint; if omitted, looked up by messageId */
  readonly conversationId?: string;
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
}
