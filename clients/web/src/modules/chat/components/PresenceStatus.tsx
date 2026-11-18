import { useI18n } from '@web/shared/i18n';

export interface PresenceStatusProps {
  /** `null` = not read yet. Nothing is drawn: a guess that flips a second later is worse than a gap. */
  readonly online: boolean | null;
}

/**
 * Online / offline for the person a direct conversation is with (FR-3.4).
 *
 * The state is in the **words**, and the dot repeats it: a filled dot for
 * online, a hollow ring for offline, so it still reads without colour. The dot
 * is `aria-hidden` — a screen reader gets the sentence, not a decoration.
 *
 * No "last seen X minutes ago": `PresenceDto` is a verdict (`online`), not a
 * timestamp (D-10 — the two-minute window is the server's), so there is no
 * time to show and none is invented here.
 */
export function PresenceStatus({ online }: PresenceStatusProps) {
  const { t } = useI18n();
  if (online === null) return null;

  return (
    <p className="ellipsis flex items-center gap-1.5 text-xs text-text-secondary">
      <span
        aria-hidden="true"
        className={`h-2 w-2 shrink-0 rounded-pill border-2 ${online ? 'border-presence-online bg-presence-online' : 'border-text-muted bg-transparent'}`}
      />
      {online ? t('presence.online') : t('presence.offline')}
    </p>
  );
}
