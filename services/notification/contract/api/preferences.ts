/**
 * The wire shapes of `GET/PUT /api/v1/notification-preferences` (D-193, FR-8.7). **Defined once and
 * imported** (D-68): the web client reads this file, so a change here fails to compile on both sides.
 *
 * What a person wants a phone notification for. Stored on the server, per person, so one choice
 * holds for the Android app and every browser they use, and for a push sent while no app is
 * running. Defaults, for a person who has never chosen: `message`, `mention` and `social` on,
 * `reaction` off, `hideContent` off.
 */
export interface NotificationPreferencesDto {
  /** A new message in a conversation that is not muted. */
  readonly message: boolean;
  /** Someone @mentions me. Outranks a *group's* mute, never a 1:1 mute. */
  readonly mention: boolean;
  /** A friend request I received, and being added to a group. */
  readonly social: boolean;
  /** Someone reacted to my message. */
  readonly reaction: boolean;
  /** Say "New message" instead of the message text (messages and mentions). */
  readonly hideContent: boolean;
}

/**
 * `PUT /api/v1/notification-preferences` — saves the fields it carries and keeps the rest (at least
 * one; an unknown field, or a value that is not a boolean, is a 400 `INVALID`). Answers `200` with the
 * full set after the save.
 */
export type UpdateNotificationPreferencesRequest = Partial<NotificationPreferencesDto>;
