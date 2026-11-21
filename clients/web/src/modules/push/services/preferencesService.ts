import { apiCall, httpClient } from '@web/api';
import type { ApiResult } from '@web/api';
import type {
  NotificationPreferencesDto,
  UpdateNotificationPreferencesRequest,
} from '@web/modules/push/types';

/**
 * What Settings needs from notification's `/notification-preferences` route (FR-8.7, D-193). Returns
 * `ApiResult`: a failure is a value. No mock, like `DeviceService`: there is no screen to build
 * against that the real route does not already serve, and a mock of "the server kept my switch" proves
 * the mock.
 */
export interface PreferencesService {
  /** `GET` — the caller's switches; the server's defaults for a person who never chose. */
  get(): Promise<ApiResult<NotificationPreferencesDto>>;
  /** `PUT` — saves the fields it carries, keeps the rest, answers the full set. */
  update(patch: UpdateNotificationPreferencesRequest): Promise<ApiResult<NotificationPreferencesDto>>;
}

interface HttpClientLike {
  get<T>(url: string): Promise<{ data: T }>;
  put<T>(url: string, body?: unknown): Promise<{ data: T }>;
}

export function createPreferencesService(client: HttpClientLike = httpClient): PreferencesService {
  return {
    get: () => apiCall(() => client.get<NotificationPreferencesDto>('/notification-preferences')),
    update: (patch) =>
      apiCall(() => client.put<NotificationPreferencesDto>('/notification-preferences', patch)),
  };
}

export const preferencesService: PreferencesService = createPreferencesService();
