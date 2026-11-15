/**
 * Two-Pass Secret Redactor.
 * Prevents API keys, bearer tokens, and secrets from appearing in error messages or logs.
 */

interface RedactRule {
  readonly pattern: RegExp;
  readonly replace: (match: string, group1?: string) => string;
}

const SECRET_RULES: readonly RedactRule[] = [
  { pattern: /sk-[a-zA-Z0-9_-]{20,}/g, replace: () => '[REDACTED]' },
  { pattern: /AIza[0-9A-Za-z_-]{35}/g, replace: () => '[REDACTED]' },
  { pattern: /Bearer\s+([a-zA-Z0-9_.-]+)/gi, replace: () => 'Bearer [REDACTED]' },
  { pattern: /"x-goog-api-key"\s*:\s*"([^"]+)"/gi, replace: () => '"x-goog-api-key": "[REDACTED]"' },
  { pattern: /"api[_-]?key"\s*:\s*"([^"]+)"/gi, replace: () => '"apiKey": "[REDACTED]"' },
  { pattern: /'api[_-]?key'\s*:\s*'([^']+)'/gi, replace: () => '"apiKey": "[REDACTED]"' },
  {
    pattern: /([?&](?:api_)?key=)[^&\s"']+/gi,
    replace: (_match, prefix = '') => `${prefix}[REDACTED]`,
  },
];

export function createRedactor(knownSecrets: readonly string[] = []) {
  const cleanSecrets = knownSecrets.filter((s) => s.length >= 6);

  return function redact(text: string): string {
    if (!text) return text;
    let result = text;

    // Pass 1: Pattern-based redaction
    for (const rule of SECRET_RULES) {
      result = result.replace(rule.pattern, (match, group1: string | undefined) =>
        rule.replace(match, group1),
      );
    }

    // Pass 2: Literal known secrets redaction
    for (const secret of cleanSecrets) {
      if (result.includes(secret)) {
        result = result.replaceAll(secret, '[REDACTED]');
      }
    }

    return result;
  };
}
