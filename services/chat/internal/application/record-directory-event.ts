import type { AppError, Result } from '@ott/kernel';
import type { DirectoryEvent, DirectoryWriter } from './ports.js';

export interface RecordDirectoryEventPorts {
  readonly directory: DirectoryWriter;
}

/**
 * Keeps chat's copy of users and blocks current (D-129). There is no rule here
 * yet — every snapshot is copied and the newest wins inside the adapter — but
 * the SQS entrypoint calls a use case, not a port, as every consumer does.
 */
export const recordDirectoryEvent = (
  ports: RecordDirectoryEventPorts,
  event: DirectoryEvent,
): Promise<Result<'applied' | 'stale', AppError>> => ports.directory.apply(event);
