import { apiCall, httpClient } from '@web/api';
import type { ApiResult } from '@web/api';
import type {
  RegisterDeviceRequest,
  RegisterDeviceResponse,
  RegisterWebPushDeviceRequest,
} from '@web/modules/push/types';

/**
 * What the app needs from notification's `/devices` routes (FR-8.5, D-189). Returns `ApiResult`: a
 * failure is a value. No mock: registration has no screen to build against, and a mock of "the server
 * remembered my token" proves the mock (the controller's tests use a plain fake).
 */
export interface DeviceService {
  /**
   * `POST /devices` — idempotent; called on every launch and token refresh. Either an Android FCM
   * token (D-189) or a browser's Web Push subscription (D-191).
   */
  register(
    request: RegisterDeviceRequest | RegisterWebPushDeviceRequest,
  ): Promise<ApiResult<RegisterDeviceResponse>>;
  /**
   * `DELETE /devices/{token}` — 204 whether or not it existed, so sign-out never fails on it. For Web
   * Push the token is the hex SHA-256 of the subscription endpoint (`endpointKey`).
   */
  unregister(token: string): Promise<ApiResult<void>>;
}

/** Only what `apiCall` needs from `httpClient`, as the other services do. */
interface HttpClientLike {
  post<T>(url: string, body?: unknown): Promise<{ data: T }>;
  delete<T>(url: string): Promise<{ data: T }>;
}

export function createDeviceService(client: HttpClientLike = httpClient): DeviceService {
  return {
    register: (request) => apiCall(() => client.post<RegisterDeviceResponse>('/devices', request)),
    // The token travels in the path: it is `[A-Za-z0-9:_.-]`, and the colon is encoded.
    unregister: (token) => apiCall(() => client.delete<void>(`/devices/${encodeURIComponent(token)}`)),
  };
}

export const deviceService: DeviceService = createDeviceService();
