export interface OpenAiModerationResult {
  readonly flagged: boolean;
  readonly categories: Record<string, boolean>;
  readonly category_scores: Record<string, number>;
}

export interface OpenAiModerationResponse {
  readonly id: string;
  readonly model: string;
  readonly results: readonly OpenAiModerationResult[];
}

export interface OpenAiChatMessage {
  readonly role: 'system' | 'user' | 'assistant';
  readonly content: string;
}

export interface OpenAiChatCompletionResponse {
  readonly id: string;
  readonly model: string;
  readonly choices: readonly {
    readonly message: OpenAiChatMessage;
    readonly finish_reason?: string;
  }[];
  readonly usage?: {
    readonly prompt_tokens: number;
    readonly completion_tokens: number;
    readonly total_tokens: number;
  };
}

export interface OpenAiEmbeddingData {
  readonly index: number;
  readonly embedding: readonly number[];
}

export interface OpenAiEmbeddingResponse {
  readonly model: string;
  readonly data: readonly OpenAiEmbeddingData[];
  readonly usage?: {
    readonly prompt_tokens: number;
    readonly total_tokens: number;
  };
}
