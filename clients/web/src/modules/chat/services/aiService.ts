import type {
  AiFeature,
  AiProvider,
  AiStatusResponse,
  RecordConsentRequest,
  RecordConsentResponse,
} from '@ai/contract/api/ai';
import type { ApiResult } from '@web/api';

export type ClientConsentRequest = Omit<RecordConsentRequest, 'userId' | 'provider'> & {
  readonly provider?: AiProvider;
};

export interface RecordAiConsentInput {
  readonly feature: AiFeature;
  readonly noticeVersion: string;
  readonly consented: boolean;
  readonly provider?: AiProvider;
}

/**
 * Frontend client seam for AI gateway metadata & explicit privacy consent (`FR-10.1`, `D-142`, `D-143`).
 */
export interface AiService {
  /** `GET /api/v1/ai/status` — feature availability flags and caller consent status. */
  getStatus(): Promise<ApiResult<AiStatusResponse>>;

  /** `POST /api/v1/ai/consent` — records caller privacy notice consent for one AI feature. */
  recordConsent(input: RecordAiConsentInput): Promise<ApiResult<RecordConsentResponse>>;
}
