import { err, ok, type AppError, type Result } from '@ott/kernel';
import type { DeletionStepReporter, MediaObjects } from '@media/application/ports.js';
import type { AccountDeletionStepReportedEvent } from '@identity/contract/events/account-deletion-step-reported.js';

/**
 * An in-memory bucket: `keys` is what it holds. `deleteByPrefix` models the
 * port's contract — idempotent, counting only what it removed.
 */
export class FakeMediaObjects implements MediaObjects {
  readonly prefixesDeleted: string[] = [];
  failWith: AppError | undefined;

  constructor(readonly keys: Set<string> = new Set()) {}

  async deleteByPrefix(prefix: string): Promise<Result<number, AppError>> {
    if (this.failWith !== undefined) return err(this.failWith);
    this.prefixesDeleted.push(prefix);
    let removed = 0;
    for (const key of [...this.keys]) {
      if (key.startsWith(prefix)) {
        this.keys.delete(key);
        removed += 1;
      }
    }
    return ok(removed);
  }
}

/** Records every report; `failWith` makes reporting itself fail, as an SNS outage would. */
export class RecordingStepReporter implements DeletionStepReporter {
  readonly reports: AccountDeletionStepReportedEvent[] = [];
  failWith: AppError | undefined;

  async report(event: AccountDeletionStepReportedEvent): Promise<Result<void, AppError>> {
    if (this.failWith !== undefined) return err(this.failWith);
    this.reports.push(event);
    return ok(undefined);
  }
}
