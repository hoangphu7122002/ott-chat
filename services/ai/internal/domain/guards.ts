/**
 * Pure TypeScript runtime type guards for validating untrusted JSON payloads
 * from AI providers without adding external schema dependencies to `@ott/ai`.
 */

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

export function parseOptionalModel(rawModel: unknown): string | undefined {
  if (rawModel === undefined) return '';
  return typeof rawModel === 'string' ? rawModel : undefined;
}

export function parseBooleanRecord(raw: unknown): Record<string, boolean> | undefined {
  if (!isRecord(raw)) return undefined;
  const result: Record<string, boolean> = {};
  for (const [key, value] of Object.entries(raw)) {
    if (typeof value !== 'boolean') return undefined;
    result[key] = value;
  }
  return result;
}

export function parseNumberRecord(raw: unknown): Record<string, number> | undefined {
  if (!isRecord(raw)) return undefined;
  const result: Record<string, number> = {};
  for (const [key, value] of Object.entries(raw)) {
    if (!isFiniteNumber(value)) return undefined;
    result[key] = value;
  }
  return result;
}
