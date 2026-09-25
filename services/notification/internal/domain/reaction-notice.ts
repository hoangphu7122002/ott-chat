/**
 * FR-8.2 says "notify when someone reacts to your message" — someone else.
 * `ReactionAddedEvent.recipientId` is the message's owner regardless of who
 * reacted, so a self-reaction (reacting to your own message) would otherwise
 * produce a notification telling a user about their own tap. That is a
 * business rule about the vocabulary of "notify", so it lives here rather
 * than as a filter improvised inside the use case.
 */
export function shouldNotifyReaction(input: {
  readonly reactorId: string;
  readonly recipientId: string;
}): boolean {
  return input.reactorId !== input.recipientId;
}
