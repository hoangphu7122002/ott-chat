import type { MessageDto } from './message.js';

/**
 * What the server pushes over the WebSocket (release #4, T0). Carries the
 * **same `MessageDto`** the HTTP route already returns — never a variant,
 * never a subset. Two shapes for one message is how a client ends up with
 * two code paths, and a bug in whichever one is exercised less.
 *
 * Discriminated by `type` even though `message` is the only kind that
 * exists today: adding a second kind of frame later (a read receipt, a
 * presence update) must be additive, never a breaking change to this one.
 */
export type SocketFrame = MessageFrame;

/** Announces that a message was sent — the socket's one and only frame kind today. */
export interface MessageFrame {
  readonly type: 'message';
  readonly message: MessageDto;
}
