export interface SelectFieldProps {
  readonly label: string;
  readonly value: string;
  readonly onChange: (value: string) => void;
  /** The "no filter" option, selected when `value` is `''`. */
  readonly anyLabel: string;
  readonly options: readonly { readonly value: string; readonly label: string }[];
}

/** A labelled `<select>` for one filter; the empty value means "any". */
export function SelectField({ label, value, onChange, anyLabel, options }: SelectFieldProps) {
  return (
    <label className="flex min-w-0 items-center gap-2 text-sm">
      <span className="text-text-secondary">{label}</span>
      <select
        value={value}
        onChange={(event) => onChange(event.target.value)}
        className="min-w-0 rounded-field border border-hairline bg-panel-bg px-3 py-1.5 pointer-coarse:min-h-tap"
      >
        <option value="">{anyLabel}</option>
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
    </label>
  );
}
