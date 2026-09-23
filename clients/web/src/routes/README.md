# routes/

`chatRouter` (`router.tsx`) — code-based TanStack Router routes, not file-based
generation: two routes does not yet need a build-time route tree.

- `/` — the conversation list (`modules/chat/pages/ConversationListPage`)
- `/c/$conversationId` — a conversation's history + composer
  (`modules/chat/pages/ConversationPage`), the first URL this app has that
  names something (ADR-007 §6) — how a conversation is linked to, reopened,
  and restored after a reload.

`ChatRouterProvider` is the one thing to mount: `<ChatRouterProvider />`, no
props. Deliberately not wired into `App.tsx` yet — that file is outside this
ticket's file scope (T4's profile/contacts screens need it too), so mounting
it is left to T5, "wire it together," the same seam discipline the backend
waves already use.
