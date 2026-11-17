/** Lower-case, accent-free: "duc" finds "Đức". Same fold the mock accounts search uses. */
export function foldText(text: string): string {
  return text
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .replace(/đ/gi, 'd')
    .toLowerCase();
}

/** Every word of `needle` must appear in at least one of `haystacks`. An empty needle matches. */
export function matchesText(haystacks: readonly (string | null | undefined)[], needle: string): boolean {
  const words = foldText(needle).split(/\s+/).filter(Boolean);
  if (words.length === 0) return true;
  const folded = haystacks.map((h) => foldText(h ?? ''));
  return words.every((word) => folded.some((h) => h.includes(word)));
}

/** One removable chip: `id` names the filter to drop, `label` is what the person reads. */
export interface FilterChip {
  readonly id: string;
  readonly label: string;
}

/** The value if it is one of `allowed`, else `undefined`. For enum-like URL params. */
export function oneOf<T extends string>(raw: string | null, allowed: readonly T[]): T | undefined {
  return allowed.find((candidate) => candidate === raw);
}
