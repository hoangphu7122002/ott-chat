import { err, unavailable, type AppError, type Result } from '@ott/kernel';
import type { TranscriptionProviderPort, TranscriptionProviderResult } from '@ai/application/ports.js';

export const createDeferredTranscriptionAdapter = (): TranscriptionProviderPort => ({
  async transcribe(audioUrl: string): Promise<Result<TranscriptionProviderResult, AppError>> {
    void audioUrl;
    return err(
      unavailable(
        'Transcription execution is deferred in Phase 0: media upload through Lambda violates AGENTS.md Rule 10',
      ),
    );
  },
});
