import { percentChange } from '@admin/modules/analytics/model';
import { useI18n } from '@admin/shared/i18n';

export interface StatTileProps {
  readonly label: string;
  readonly value: number;
  /** The same figure over the window immediately before this one. `undefined` while it is still loading. */
  readonly previous: number | undefined;
  /** How long the window is, for the comparison's own sentence. */
  readonly days: number;
  readonly isLoading: boolean;
  readonly isError: boolean;
}

/**
 * One headline figure (T28).
 *
 * The screen used to open with six pictures and no totals: every answer had to
 * be read off a shape, and none of the shapes carried a number. These three
 * tiles are what a person came for — how many messages, how many people, how
 * many new accounts — stated once, in words and digits, before any chart.
 *
 * ## The direction is an absolute difference, not only a percentage
 *
 * `percentChange` returns `undefined` when the previous window is zero, which
 * on a quiet stack is most of the time. Rather than print `+∞`, `+100%` or
 * nothing, the tile always shows the **difference** (`+16`) and adds the
 * percentage only when there is a denominator to divide by.
 *
 * ## Up is accent, down is grey, and neither is red
 *
 * A fall in messages is not an error, and this screen has no idea what the
 * target was. `--color-danger` is reserved for something that actually went
 * wrong; a direction is information, not a verdict.
 */
export function StatTile({ label, value, previous, days, isLoading, isError }: StatTileProps) {
  const { t, formatNumber } = useI18n();

  const difference = previous === undefined ? undefined : value - previous;
  const percent = previous === undefined ? undefined : percentChange(value, previous);

  return (
    <section className="min-w-0 rounded-panel border border-hairline bg-panel-bg p-4">
      <h3 className="ellipsis text-xs font-medium text-text-secondary">{label}</h3>

      {isError ? (
        <p role="alert" className="mt-2 text-sm text-danger">
          {t('chart.loadFailed')}
        </p>
      ) : (
        <p className="mt-1 text-3xl leading-tight font-semibold tabular-nums text-text-primary">
          {isLoading ? <span className="text-text-muted">—</span> : formatNumber(value)}
        </p>
      )}

      {!isError && !isLoading && (
        <p className="mt-1 flex min-w-0 flex-wrap items-baseline gap-x-1.5 text-xs">
          {difference === undefined || difference === 0 ? (
            <span className="text-text-muted">{t('stats.delta.none')}</span>
          ) : (
            <span
              className={`font-semibold tabular-nums ${difference > 0 ? 'text-accent-fg' : 'text-text-secondary'}`}
            >
              <span aria-hidden="true">{difference > 0 ? '▲' : '▼'} </span>
              <span className="sr-only">
                {difference > 0 ? t('stats.delta.increase') : t('stats.delta.decrease')}{' '}
              </span>
              {formatNumber(Math.abs(difference))}
              {percent !== undefined && ` (${formatNumber(Math.abs(percent))}%)`}
            </span>
          )}
          <span className="ellipsis text-text-muted">{t('stats.vsPrevious', { days })}</span>
        </p>
      )}
    </section>
  );
}
