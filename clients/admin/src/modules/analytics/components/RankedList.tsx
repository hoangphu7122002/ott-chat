import { MIN_BAR_PX, proportionalScale } from '@admin/modules/analytics/model';
import { useI18n } from '@admin/shared/i18n';

export interface RankedListItem {
  readonly id: string;
  readonly label: string;
  readonly count: number;
}

export interface RankedListProps {
  items: readonly RankedListItem[];
  /** Numbered "1. name" (a ranking) or plain "name" (categories that merely happen to be sorted). */
  numbered?: boolean;
}

/** FR-6.4 — most active groups. A ranked list, not a bar chart: a name reads better than a category label. */
export function RankedList({ items, numbered = true }: RankedListProps) {
  const { formatNumber } = useI18n();
  const widths = proportionalScale(
    items.map((item) => item.count),
    100,
  );

  return (
    <ol className="space-y-2">
      {items.map((item, index) => (
        <li key={item.id} className="min-w-0 text-sm">
          <div className="flex min-w-0 items-center justify-between gap-3">
            <span className="ellipsis min-w-0 flex-1 text-text-primary">
              {numbered && `${formatNumber(index + 1)}. `}
              {item.label}
            </span>
            <span className="shrink-0 tabular-nums text-text-secondary">{formatNumber(item.count)}</span>
          </div>
          <div className="mt-1.5 h-1.5 rounded-pill bg-surface-hover">
            <div
              className="h-1.5 rounded-pill bg-accent"
              style={{
                width: `${widths[index] ?? 0}%`,
                minWidth: item.count > 0 ? `${MIN_BAR_PX}px` : undefined,
              }}
            />
          </div>
        </li>
      ))}
    </ol>
  );
}
