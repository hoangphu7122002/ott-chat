import type { MessageDto } from '@chat/contract/api/message.js';
import type { Message } from '@chat/domain/message.js';

/**
 * Domain message → the wire shape, in a module **both** adapters may import.
 *
 * It started under `adapters/inbound/http/translate/`, and the outbound socket
 * poster needed the same mapping — which rule 3 refused, correctly: an outbound
 * adapter importing an inbound one is how two adapters quietly become one
 * component. The rule caught it on the first `make ci`.
 *
 * The answer is not to duplicate the mapping (two shapes for one message is the
 * exact thing T0's contract exists to prevent) but to move it somewhere neither
 * adapter owns. `adapters/translate/` is that place: it is under `adapters/`
 * because translation is an adapter concern, and under neither `inbound/` nor
 * `outbound/` because it belongs to both.
 */
export const toMessageDto = (message: Message): MessageDto => ({
  id: message.id,
  conversationId: message.conversationId,
  senderId: message.senderId,
  // The domain wraps the value (`MessageKind` is `{ value }`, so it cannot be
  // confused with any other string); the wire carries the value itself, spelled
  // literally in `contract/` because contract must not import domain.
  kind: message.kind.value,
  body: message.body,
  clientMsgId: message.clientMsgId,
  seq: message.seq,
  createdAt: message.createdAt.toISOString(),

  // FR-5.6 / FR-7.2. The body is dropped here, at the one place every message
  // becomes a wire shape, rather than left to each caller to remember: a
  // retracted body has no reason to leave the server, and "the client will
  // check `retractedAt`" is a rule that holds until one client does not.
  ...(message.retractedAt === null
    ? {}
    : {
        body: '',
        retractedAt: message.retractedAt.toISOString(),
        ...(message.retractedReason === null ? {} : { retractedReason: message.retractedReason }),
      }),
});
