import type { MessageKey } from '@web/shared/i18n';
import type {
  NotificationPreferencesDto,
  UpdateNotificationPreferencesRequest,
} from '@web/modules/push/types';

/**
 * Settings, "Notification types" (FR-8.7, D-193): what the person wants a phone notification for.
 * The *values* are the server's (it decides, per recipient, before sending; the defaults live there
 * too, so this module carries none — until the server answers, the switches are inert). This file only
 * knows which switches exist, in what order, and under what words.
 */

/** The type switches, in the order they are drawn. `hideContent` is a different kind of switch and has its own row. */
export type NotificationTypeKey = 'message' | 'mention' | 'social' | 'reaction';

export interface NotificationTypeRow {
  readonly key: NotificationTypeKey;
  readonly label: MessageKey;
  readonly hint: MessageKey;
}

export const NOTIFICATION_TYPE_ROWS: readonly NotificationTypeRow[] = [
  { key: 'message', label: 'notifyTypes.message', hint: 'notifyTypes.messageHint' },
  { key: 'mention', label: 'notifyTypes.mention', hint: 'notifyTypes.mentionHint' },
  { key: 'social', label: 'notifyTypes.social', hint: 'notifyTypes.socialHint' },
  { key: 'reaction', label: 'notifyTypes.reaction', hint: 'notifyTypes.reactionHint' },
];

/** What the cache holds after a tap, before the server confirms it (optimistic, like the privacy switches). */
export const applyPreferencesPatch = (
  current: NotificationPreferencesDto,
  patch: UpdateNotificationPreferencesRequest,
): NotificationPreferencesDto => ({
  message: patch.message ?? current.message,
  mention: patch.mention ?? current.mention,
  social: patch.social ?? current.social,
  reaction: patch.reaction ?? current.reaction,
  hideContent: patch.hideContent ?? current.hideContent,
});
