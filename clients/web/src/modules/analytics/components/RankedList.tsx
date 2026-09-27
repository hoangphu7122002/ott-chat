import { proportionalScale } from '@web/modules/analytics/model';

export interface RankedListItem {
  readonly id: string;
  readonly label: string;
  readonly count: number;
}

export interface RankedListProps {
  items: readonly RankedListItem[];
}

/** FR-6.4 — most active groups. A ranked list, not a bar chart: a name reads better than a category label. */
export function RankedList({ items }: RankedListProps) {
  const widths = proportionalScale(
    items.map((item) => item.count),
    100,
  );

  return (
    <ol className="space-y-2">
      {items.map((item, index) => (
        <li key={item.id} className="text-sm">
          <div className="flex items-center justify-between">
            <span className="text-slate-700">
              {index + 1}. {item.label}
            </span>
            <span className="tabular-nums text-slate-500">{item.count}</span>
          </div>
          <div className="mt-1 h-1.5 rounded-full bg-slate-100">
            <div
              className="h-1.5 rounded-full bg-slate-700"
              style={{ width: `${widths[index] ?? 0}%` }}
            />
          </div>
        </li>
      ))}
    </ol>
  );
}
