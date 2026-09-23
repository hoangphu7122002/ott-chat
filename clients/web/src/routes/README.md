# routes/

Empty on purpose.

The app has one signed-in screen, so a route table would have one route in it and
`App.tsx` decides between "signed in" and "not" with an `if`.

Routing arrives with the conversation list, because that is when a URL has to name
something — `/c/:conversationId` is how a conversation is linked to, reopened, and
restored after a reload. Adding TanStack Router at that point costs the same as
adding it now and answers a question that actually exists (ADR-007 §6).
