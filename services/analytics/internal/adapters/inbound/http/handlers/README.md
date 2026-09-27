# handlers/

One file per ticket that owns it, so #58, #59 and #60 — meant to run in
parallel — never edit the same file. Same reasoning as
`services/chat/internal/adapters/inbound/http/handlers/README.md`, which this
release copies rather than reinvents.

| File | Owned by |
|---|---|
| `reads.ts` | **ticket #58** — FR-6.1, 6.2, 6.3, 6.5 |
| `top-groups.ts` | **ticket #59** — FR-6.4 |
| `registrations.ts` | **ticket #60** — FR-6.6 |

`../routes.ts` names all of them and was written once, by this seam ticket
(#57). **Nobody edits `routes.ts` or another ticket's file.**

Each handler here answers `501` today, naming the ticket that implements it. A
route that exists and is honest about not working yet is worth more than one
that does not exist: the contract is visible, a client can be written against
it, and `assertRoutesAreUnambiguous` has already proved the table is
unambiguous with these paths in it.
