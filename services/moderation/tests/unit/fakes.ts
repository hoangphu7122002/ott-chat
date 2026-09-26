import { ok, type AppError, type Result } from '@ott/kernel';
import type { ProcessedEventsRepository, RetractionClient } from '@moderation/application/ports.js';

/** Hand-written in-memory fake — no mocking library, no I/O. */
export class FakeProcessedEventsRepository implements ProcessedEventsRepository {
  private readonly seen = new Set<string>();

  async hasProcessed(eventId: string, handler: string): Promise<Result<boolean, AppError>> {
    return ok(this.seen.has(`${eventId}:${handler}`));
  }

  async markProcessed(eventId: string, handler: string): Promise<Result<boolean, AppError>> {
    const key = `${eventId}:${handler}`;
    if (this.seen.has(key)) return ok(false);
    this.seen.add(key);
    return ok(true);
  }
}

/** Records every call so a test can assert what was retracted, and why. */
export class FakeRetractionClient implements RetractionClient {
  readonly calls: { conversationId: string; messageId: string; reason: string }[] = [];
  private result: Result<void, AppError> = ok(undefined);

  setResult(result: Result<void, AppError>): void {
    this.result = result;
  }

  async retract(conversationId: string, messageId: string, reason: string): Promise<Result<void, AppError>> {
    this.calls.push({ conversationId, messageId, reason });
    return this.result;
  }
}
