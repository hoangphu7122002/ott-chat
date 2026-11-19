import { useEffect, useRef } from 'react';
import { AvatarView } from '@web/shared/components/AvatarView';
import { personAvatar } from '@web/shared/model/avatar';
import { useI18n } from '@web/shared/i18n';
import { OTT_AI_PICKER_ID } from '@web/modules/chat/model/ai';
import type { MentionCandidate } from '@web/modules/chat/model/mentions';

/** The ids the composer's textarea points at (`aria-controls`, `aria-activedescendant`). */
export const MENTION_LISTBOX_ID = 'mention-listbox';
export const mentionOptionId = (userId: string): string => `mention-option-${userId}`;

/**
 * The member picker that opens when `@` is typed in a group composer (FR-5.13).
 *
 * **A listbox the textarea drives, not a control that takes focus.** The user is
 * mid-sentence; moving focus into a menu would drop the caret. So focus stays in
 * the text box, which names this list (`aria-controls`) and the highlighted
 * option (`aria-activedescendant`), and `Composer` handles ↑ ↓ Enter Tab Esc.
 * That is the ARIA 1.2 "listbox popup" pattern, and it is what makes the picker
 * work from the keyboard alone and announce itself to a screen reader.
 *
 * Mouse and touch pick on `mousedown` with the default prevented, for the same
 * reason: a click would blur the textarea before it lands.
 *
 * It floats above the composer (`bottom-full`) rather than below, because the
 * composer is the bottom edge of the screen, and caps its height so a group of
 * fifty scrolls inside it instead of covering the thread.
 */
export function MentionPicker({
  candidates,
  activeId,
  onPick,
  onHover,
}: {
  readonly candidates: readonly MentionCandidate[];
  readonly activeId: string | null;
  readonly onPick: (candidate: MentionCandidate) => void;
  readonly onHover: (userId: string) => void;
}) {
  const { t, tp } = useI18n();
  const activeRef = useRef<HTMLLIElement | null>(null);

  // Arrowing past the visible rows must scroll the highlighted one into view.
  useEffect(() => {
    activeRef.current?.scrollIntoView({ block: 'nearest' });
  }, [activeId]);

  return (
    <div className="absolute inset-x-pane-x bottom-full z-30 mb-1 max-w-sm">
      {/* Spoken, not drawn: how many people the typed letters narrowed to. */}
      <p role="status" className="sr-only">
        {tp('mention.results', candidates.length)}
      </p>
      <ul
        id={MENTION_LISTBOX_ID}
        role="listbox"
        aria-label={t('mention.listLabel')}
        className="max-h-56 overflow-y-auto rounded-panel bg-popover-bg p-1 shadow-popover ring-1 ring-hairline"
      >
        {candidates.map((candidate) => {
          const active = candidate.userId === activeId;
          return (
            <li
              key={candidate.userId}
              id={mentionOptionId(candidate.userId)}
              ref={active ? activeRef : undefined}
              role="option"
              aria-selected={active}
              onMouseDown={(event) => {
                event.preventDefault();
                onPick(candidate);
              }}
              onMouseEnter={() => onHover(candidate.userId)}
              className={`flex min-h-tap cursor-pointer items-center gap-2 rounded-field px-2 text-sm text-text-primary pointer-fine:min-h-hit ${
                active ? 'bg-accent-soft ring-1 ring-accent' : 'hover:bg-surface-hover'
              }`}
            >
              {candidate.userId === OTT_AI_PICKER_ID ? (
                <>
                  <span
                    aria-hidden="true"
                    className="flex size-7 shrink-0 items-center justify-center rounded-pill bg-accent-soft text-micro font-bold text-accent"
                  >
                    AI
                  </span>
                  <span className="font-semibold text-accent">@{candidate.displayName}</span>
                  <span className="ellipsis min-w-0 flex-1 text-micro text-text-muted">
                    {t('ai.ask.suggestionHint')}
                  </span>
                </>
              ) : (
                <>
                  <AvatarView
                    avatar={personAvatar({
                      userId: candidate.userId,
                      displayName: candidate.displayName,
                      avatarUrl: candidate.avatarUrl ?? null,
                    })}
                    size="sm"
                  />
                  <span className="ellipsis min-w-0 flex-1">{candidate.displayName}</span>
                </>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
