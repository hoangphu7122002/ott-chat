/**
 * A short, always-visible choice between a few options — theme, density. Styled
 * exactly like `LocaleSwitch` (which it is the generic form of), and for the same
 * reason a row of buttons rather than a `<select>`: every option is on screen, a
 * tap changes it, and `aria-pressed` says which one is on.
 *
 * The group's name comes from a visible label (`labelledBy`) so the word is on
 * screen once and in the accessibility tree once.
 */
export interface SegmentedControlProps<T extends string> {
  readonly labelledBy: string;
  readonly value: T;
  readonly options: readonly { readonly value: T; readonly label: string }[];
  readonly onChange: (next: T) => void;
}

export function SegmentedControl<T extends string>({
  labelledBy,
  value,
  options,
  onChange,
}: SegmentedControlProps<T>) {
  return (
    <div
      role="group"
      aria-labelledby={labelledBy}
      className="inline-flex shrink-0 rounded-field bg-surface-hover p-1"
    >
      {options.map((option) => {
        const active = option.value === value;
        return (
          <button
            key={option.value}
            type="button"
            aria-pressed={active}
            onClick={() => onChange(option.value)}
            className={`tap-target flex items-center justify-center rounded-field px-3 text-sm font-semibold transition-colors ${
              active
                ? 'bg-panel-bg text-text-primary shadow-panel'
                : 'text-text-secondary hover:text-text-primary'
            }`}
          >
            {option.label}
          </button>
        );
      })}
    </div>
  );
}
