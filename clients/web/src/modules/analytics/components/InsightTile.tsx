export interface InsightTileProps {
  readonly label: string;
  /** Already formatted. */
  readonly value: string;
  /** One line under the figure: a unit, a comparison, or what the figure covers. */
  readonly hint?: string | undefined;
}

/** A headline figure that carries its own wording (a streak, an average) — `StatTile` is for counts with a delta. */
export function InsightTile({ label, value, hint }: InsightTileProps) {
  return (
    <section className="min-w-0 rounded-panel border border-hairline bg-panel-bg p-4">
      <h3 className="ellipsis text-xs font-medium text-text-secondary">{label}</h3>
      <p className="mt-1 text-3xl leading-tight font-semibold tabular-nums text-text-primary">{value}</p>
      {hint !== undefined && <p className="ellipsis mt-1 text-xs text-text-muted">{hint}</p>}
    </section>
  );
}
