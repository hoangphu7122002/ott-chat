import type { FilterChip } from '@admin/shared/table/filters';
import { useI18n } from '@admin/shared/i18n';

export interface FilterChipsProps {
  readonly chips: readonly FilterChip[];
  readonly onRemove: (id: string) => void;
  readonly onClear: () => void;
}

/** The filters in force, each removable on its own, plus "Clear filters". Renders nothing when there are none. */
export function FilterChips({ chips, onRemove, onClear }: FilterChipsProps) {
  const { t } = useI18n();
  if (chips.length === 0) return null;
  return (
    <ul aria-label={t('table.filters')} className="mb-3 flex flex-wrap items-center gap-2">
      {chips.map((chip) => (
        <li key={chip.id}>
          <button
            type="button"
            onClick={() => onRemove(chip.id)}
            aria-label={t('table.removeFilter', { label: chip.label })}
            className="inline-flex max-w-full items-center gap-1.5 rounded-pill bg-accent-soft px-3 py-1 text-xs font-medium text-accent-strong hover:bg-surface-selected pointer-coarse:min-h-tap"
          >
            <span className="ellipsis">{chip.label}</span>
            <span aria-hidden="true">×</span>
          </button>
        </li>
      ))}
      <li>
        <button
          type="button"
          onClick={onClear}
          className="rounded-pill px-3 py-1 text-xs font-medium text-text-secondary underline hover:text-text-primary pointer-coarse:min-h-tap"
        >
          {t('table.clearFilters')}
        </button>
      </li>
    </ul>
  );
}
