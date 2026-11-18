import { err, ok, type AppError, type Result } from '@ott/kernel';
import type { AccountErasure, DeletionStepReporter } from '@notification/application/ports.js';
import type { AccountDeletionStepReportedEvent } from '@identity/contract/events/account-deletion-step-reported.js';

/** Records each erasure; `failWith` models the database being down. */
export class FakeAccountErasure implements AccountErasure {
  readonly erased: { recipientId: string; now: Date }[] = [];
  failWith: AppError | undefined;

  async eraseFor(recipientId: string, now: Date): Promise<Result<void, AppError>> {
    if (this.failWith !== undefined) return err(this.failWith);
    this.erased.push({ recipientId, now });
    return ok(undefined);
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
