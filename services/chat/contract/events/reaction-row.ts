/** One person's reaction on a message, as carried on a reaction event (D-129). */
export interface ReactionRowDto {
  readonly userId: string;
  /** The reaction code (`heart`), never the character — GLOSSARY.md "Reaction". */
  readonly code: string;
}
