# handlers/

One file per resource area that a *future* release owns, so two releases running
at once never edit the same file.

`../handlers.ts` is untouched: it holds everything shipped in releases #3 to #5
and works. Splitting 229 lines of working code to make this directory tidy would
have been a refactor with no behavioural goal, taken while two releases were
about to start — so it was not done. The files here are additions, not a
reorganisation.

| File | Owned by |
|---|---|
| `media.ts` | **release #6** |
| `reactions.ts` · `read-state.ts` | **release #7** |

`../routes.ts` names all of them and was written once, by the seam ticket.
**Neither release edits `routes.ts`, `handlers.ts`, or the other's file** — which
is the collision findings F-11 and F-12 describe, arriving for a third time and
being designed out instead.

Each handler here answers `501` today, naming the release that implements it. A
route that exists and is honest about not working yet is worth more than one that
does not exist: the contract is visible, a client can be written against it, and
`assertRoutesAreUnambiguous` has already proved the table is unambiguous with
these paths in it.
