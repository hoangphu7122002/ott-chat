/**
 * Re-exported, never redeclared (AGENTS rule 14, ADR-007 §4): a hand-written copy of the request
 * shape is a second definition of the contract, free to drift.
 */
export type {
  DevicePlatformDto,
  RegisterDeviceRequest,
  RegisterDeviceResponse,
  RegisterWebPushDeviceRequest,
} from '@notification/contract/api/device';
export type {
  NotificationPreferencesDto,
  UpdateNotificationPreferencesRequest,
} from '@notification/contract/api/preferences';
