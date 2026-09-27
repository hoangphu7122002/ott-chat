import { createServiceAdapter } from '@web/api';
import { createMockAnalyticsService } from './analyticsService.mock';
import { createRealAnalyticsService } from './analyticsService.real';
import type { AnalyticsService } from './analyticsService';

export type { AnalyticsService } from './analyticsService';

/**
 * Which implementation the app calls, picked by `USE_MOCK_ANALYTICS` (ADR-007
 * §4, D-108). Both are built from `@analytics/contract/api/statistics`, so
 * this is the only place a hook needs to know the flag exists.
 */
export const analyticsService: AnalyticsService = createServiceAdapter(
  { mock: createMockAnalyticsService, real: createRealAnalyticsService },
  { featureFlagKey: 'USE_MOCK_ANALYTICS' },
);
