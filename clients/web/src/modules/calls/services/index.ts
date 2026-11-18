import { createServiceAdapter } from '@web/api';
import { createMockCallsService } from './callsService.mock';
import { createRealCallsService } from './callsService.real';
import type { CallsService } from './callsService';

export type { CallsService } from './callsService';

/** Picks the mock or the real `CallsService` behind `USE_MOCK_CHAT` — the endpoints are chat's (ADR-007 §4). */
export function createCallsService(): CallsService {
  return createServiceAdapter(
    { mock: () => createMockCallsService(), real: () => createRealCallsService() },
    { featureFlagKey: 'USE_MOCK_CHAT' },
  );
}
