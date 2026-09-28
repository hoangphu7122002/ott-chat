import { STATISTICS_WINDOWS } from '@web/modules/analytics/hooks/useStatistics';
import type { StatisticsWindow } from '@web/modules/analytics/hooks/useStatistics';
import { useI18n } from '@web/shared/i18n';

export interface RangePickerProps {
  readonly value: StatisticsWindow;
  readonly onChange: (value: StatisticsWindow) => void;
}

/**
 * How long a window the whole screen is reporting on (T28).
 *
 * Thirty days used to be the only view, and it was not labelled as a choice.
 *
 * ## Why a segmented control of three, and not a date picker
 *
 * Every range route takes `from` and `to` as `YYYY-MM-DD` and nothing else
 * (`StatisticsRangeQuery`) — two free dates would be well within what the
 * server accepts. Three fixed lengths are chosen anyway, because the
 * comparison under each headline figure is "the window of the same length
 * immediately before this one", and that sentence is only true while both
 * windows are the same length. A free `from`/`to` makes the direction arrow
 * either wrong or a second control nobody asked for.
 *
 * `aria-pressed` rather than a radio group: these are three buttons that do
 * something, and only one of them is currently in effect. `tap-target` puts
 * every one of them over the 44px floor at 390px.
 */
export function RangePicker({ value, onChange }: RangePickerProps) {
  const { t, formatNumber } = useI18n();

  return (
    <div
      role="group"
      aria-label={t('stats.window.label')}
      className="flex shrink-0 items-center gap-1 rounded-field border border-hairline bg-panel-bg p-1"
    >
      {STATISTICS_WINDOWS.map((days) => {
        const selected = days === value;
        return (
          <button
            key={days}
            type="button"
            aria-pressed={selected}
            onClick={() => onChange(days)}
            className={`tap-target flex items-center justify-center rounded-field px-3 text-sm font-medium tabular-nums transition-colors ${
              selected
                ? 'bg-accent text-accent-contrast'
                : 'text-text-secondary hover:bg-surface-hover hover:text-text-primary'
            }`}
          >
            {t('stats.windowDays', { days: formatNumber(days) })}
          </button>
        );
      })}
    </div>
  );
}
