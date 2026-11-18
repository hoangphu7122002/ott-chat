export interface ShareRow {
  readonly id: string;
  readonly label: string;
  readonly count: string;
  readonly percent: number;
}

/**
 * A mix as rows: label, bar, percent. Real text in a list, so the figure
 * reads aloud; the bar is decorative. Callers drop zero rows.
 */
export function ShareList({ rows }: { readonly rows: readonly ShareRow[] }) {
  return (
    <ul className="flex flex-col gap-3">
      {rows.map((row) => (
        <li key={row.id} className="min-w-0">
          <div className="flex items-baseline justify-between gap-2 text-sm">
            <span className="ellipsis text-text-primary">{row.label}</span>
            <span className="shrink-0 text-xs tabular-nums text-text-secondary">
              {row.count} · {row.percent}%
            </span>
          </div>
          <div aria-hidden="true" className="mt-1 h-2 overflow-hidden rounded-pill bg-hairline">
            <div className="h-full rounded-pill bg-accent" style={{ width: `${row.percent}%` }} />
          </div>
        </li>
      ))}
    </ul>
  );
}
