export { httpClient, createHttpClient, apiCall } from './httpClient';
export type { ApiResult } from './httpClient';
export { apiErrorText, extractRateLimitDetail, toApiError } from './errors';
export type { ApiError, ApiErrorDetail, RateLimitDetail, RateLimitScope } from './errors';
export { createServiceAdapter } from './serviceAdapter';
export { unwrapApiResult, ApiResultError } from './unwrapApiResult';
