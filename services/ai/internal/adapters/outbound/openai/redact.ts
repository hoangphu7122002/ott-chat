/**
 * Two-Pass Secret Redactor.
 * Prevents API keys, bearer tokens, and secrets from appearing in error messages or logs.
 */

const SECRET_PATTERNS = [
  /sk-[a-zA-Z0-9_-]{20,}/g,
  /Bearer\s+([a-zA-Z0-9_.-]+)/gi,
  /"api[_-]?key"\s*:\s*"([^"]+)"/gi,
  /'api[_-]?key'\s*:\s*'([^']+)'/gi,
];

export function createRedactor(knownSecrets: readonly string[] = []) {
  const cleanSecrets = knownSecrets.filter((s) => s.length >= 6);

  return function redact(text: string): string {
    if (!text) return text;
    let result = text;

    // Pass 1: Pattern-based redaction
    for (const pattern of SECRET_PATTERNS) {
      result = result.replace(pattern, (match) => {
        if (match.toLowerCase().startsWith('bearer ')) {
          return 'Bearer [REDACTED]';
        }
        if (match.toLowerCase().includes('api_key') || match.toLowerCase().includes('apikey')) {
          return '"apiKey": "[REDACTED]"';
        }
        return '[REDACTED]';
      });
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
