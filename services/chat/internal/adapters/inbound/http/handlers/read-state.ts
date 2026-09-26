import type { HttpResponse } from '@ott/platform/http';
import { notImplemented } from './not-implemented.js';

/**
 * Delivery and read position (FR-3.7, FR-9.2) — **release #7 owns this file**.
 *
 * `PUT /conversations/:id/read` — a **high-water mark**, not an event per
 * message: the client sends the highest `seq` it has seen, debounced, and the
 * server moves `conversation_members.last_read_seq`. Both columns already exist
 * and nothing writes them.
 *
 * PUT because it is idempotent and monotonic — replaying it, or receiving it out
 * of order, must never move the mark backwards. Enforce that server-side rather
 * than trusting the client to be ordered.
 *
 * **FR-9.2 falls out for free**: read state lives on the *membership*, not on
 * the device, so reading on a phone clears the badge on a desktop with nothing
 * extra built.
 *
 * ⚠️ This is the first endpoint a client calls on scroll, so it is the first
 * place a client can generate real write load. One request per scroll pause,
 * never one per message.
 */
export async function putReadPosition(): Promise<HttpResponse> {
  return notImplemented('release #7', 'read position');
}
