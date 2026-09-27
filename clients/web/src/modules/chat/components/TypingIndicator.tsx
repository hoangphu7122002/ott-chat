export interface TypingIndicatorProps {
  readonly typists: readonly string[];
}

/**
 * "Someone is typing…" (FR-3.5) — release #7, T6.
 *
 * Renders nothing when nobody is, rather than reserving a line: a row that is
 * usually blank moves the message list every time it fills, which is more
 * distracting than the indicator is useful.
 *
 * Shows a count rather than names for more than one person. Names would need a
 * profile lookup per typist, on a signal that expires in five seconds and is
 * capped at nine people by D-11 — a lot of requests for something nobody reads
 * carefully.
 */
export function TypingIndicator({ typists }: TypingIndicatorProps) {
  if (typists.length === 0) return null;

  const label = typists.length === 1 ? 'Someone is typing…' : `${typists.length} people are typing…`;

  return (
    <div className="px-4 pb-1 text-xs italic text-slate-400" aria-live="polite">
      {label}
    </div>
  );
}
