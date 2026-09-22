import pino from 'pino';
import { config } from './config.js';

/**
 * Narrow enough that a use case can depend on it without importing pino
 * (AGENTS.md rule 17 — `application` never imports `shared/platform` directly,
 * but a PORT shaped like this is what gets injected in).
 */
export interface Logger {
  info(message: string, fields?: Record<string, unknown>): void;
  warn(message: string, fields?: Record<string, unknown>): void;
  error(message: string, fields?: Record<string, unknown>): void;
}

const REDACTED = '[REDACTED]';
// The WebSocket JWT arrives in the query string (a documented trap) — never let a
// full token reach a log line, whether it is the message or a field's value.
const TOKEN_PATTERN = /token=[^&\s"']*/gi;

function redactString(value: string): string {
  return value.replace(TOKEN_PATTERN, `token=${REDACTED}`);
}

function redactValue(value: unknown): unknown {
  if (typeof value === 'string') return redactString(value);
  if (Array.isArray(value)) return value.map(redactValue);
  if (value !== null && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>).map(([key, v]) => [key, redactValue(v)]),
    );
  }
  return value;
}

const options: pino.LoggerOptions = { level: config.LOG_LEVEL };

function toLogger(instance: pino.Logger): Logger {
  const log = (level: 'info' | 'warn' | 'error', message: string, fields?: Record<string, unknown>): void => {
    const redactedMessage = redactString(message);
    if (fields === undefined) {
      instance[level](redactedMessage);
    } else {
      instance[level](redactValue(fields) as Record<string, unknown>, redactedMessage);
    }
  };
  return {
    info: (message, fields) => log('info', message, fields),
    warn: (message, fields) => log('warn', message, fields),
    error: (message, fields) => log('error', message, fields),
  };
}

/**
 * A structured JSON logger carrying `traceId` on every line (NFR-14).
 * `destination` is exposed only so tests can capture output — production callers omit it.
 */
export function createLogger(traceId: string, destination?: pino.DestinationStream): Logger {
  const root = destination ? pino(options, destination) : pino(options);
  return toLogger(root.child({ traceId }));
}
