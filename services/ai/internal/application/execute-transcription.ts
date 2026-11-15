import { ok, type AppError, type Result } from '@ott/kernel';
import type { AiProvider, TranscribeRequest, TranscribeResponse } from '@ai/contract/api/ai.js';
import { checkFeatureAndConsent, type CheckAndReserveDeps } from './check-and-reserve.js';
import type { TranscriptionProviderPort } from './ports.js';

export interface ExecuteTranscriptionDeps extends Pick<CheckAndReserveDeps, 'featureFlags' | 'consentStore'> {
  readonly transcriptionProvider: TranscriptionProviderPort;
  readonly provider?: AiProvider | undefined;
}

export async function executeTranscription(
  deps: ExecuteTranscriptionDeps,
  request: TranscribeRequest,
): Promise<Result<TranscribeResponse, AppError>> {
  const provider = deps.provider ?? 'openai';
  const access = await checkFeatureAndConsent(deps, {
    callerUserId: request.callerUserId,
    feature: 'transcription',
    provider,
  });
  if (!access.ok) {
    return access;
  }

  const result = await deps.transcriptionProvider.transcribe(request.audioUrl);
  if (!result.ok) {
    return result;
  }

  return ok({
    text: result.value.text,
    provider,
    model: result.value.model,
  });
}
