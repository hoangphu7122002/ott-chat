import { useI18n } from '@web/shared/i18n';

export interface TypingIndicatorProps {
  readonly typists: readonly string[];
}

/** The three dots, staggered so they read as a wave rather than a blink. */
const DOT_DELAYS_MS = [0, 180, 360];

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
 *
 * **Drawn, not written (UI redesign T4).** The shape everyone already knows is
 * three dots in an incoming bubble, so that is what is on screen; the sentence
 * is still in the DOM, screen-reader-only, which is the one place it is worth
 * spelling out. That keeps the same `aria-live` announcement while the pane
 * stops carrying a line of italic prose that no messenger has.
 */
export function TypingIndicator({ typists }: TypingIndicatorProps) {
  const { t } = useI18n();
  if (typists.length === 0) return null;

  // Two keys rather than a plural pair: English changes the whole sentence
  // ("Someone is typing"), not the ending of a noun, so `_one`/`_other` on one
  // key would have forced a count into a sentence that has none.
  const label = typists.length === 1 ? t('typing.one') : t('typing.many', { count: typists.length });

  return (
    <div className="flex items-center px-pane-x pb-1" aria-live="polite">
      <span className="sr-only">{label}</span>
      <span
        title={label}
        aria-hidden="true"
        className="inline-flex items-center gap-1 rounded-bubble rounded-bl-bubble-tight bg-bubble-other-bg px-3 py-2"
      >
        {DOT_DELAYS_MS.map((delay) => (
          <span
            key={delay}
            className="size-1.5 animate-pulse rounded-pill bg-bubble-other-meta"
            style={{ animationDelay: `${delay}ms`, animationDuration: '1.1s' }}
          />
        ))}
      </span>
    </div>
  );
}
