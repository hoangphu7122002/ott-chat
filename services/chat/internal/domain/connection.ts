/**
 * One open WebSocket session held by a user (GLOSSARY.md "Connection"). A
 * user may hold several at once, across devices — every one receives every
 * message.
 *
 * Transient: it may vanish without notice (a browser tab closes, a network
 * blinks). Durability comes from the message being stored, never from the
 * connection — see `ConnectionRepository` in `application/ports.ts`.
 *
 * `connectionId` is an opaque string handed out by API Gateway. It carries
 * no rule of its own, so it stays a plain `string` here rather than a
 * validated value object.
 */
export interface Connection {
  readonly userId: string;
  readonly connectionId: string;
  readonly connectedAt: Date;
}
