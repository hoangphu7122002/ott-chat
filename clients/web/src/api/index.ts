export { httpClient, createHttpClient, apiCall } from './httpClient';
export type { ApiResult } from './httpClient';
export { apiErrorText, toApiError } from './errors';
export type { ApiError, ApiErrorDetail } from './errors';
export { createServiceAdapter } from './serviceAdapter';
export { unwrapApiResult, ApiResultError } from './unwrapApiResult';
