/**
 * One open WebSocket session held by a user (GLOSSARY.md "Connection"). A
 * user may hold several at once, across devices — every one receives every
 * message.
 *
 * Moved from `services/chat` (release #5, T7): fan-out's delivery mechanics
 * live here now, chat-ws's own registration lifecycle stays in `chat` (see
 * `docs/decisions.md` for the boundary this ticket drew). Unchanged from
 * chat's copy — same shape, same reasoning.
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
