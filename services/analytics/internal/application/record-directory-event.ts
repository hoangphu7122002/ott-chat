import type { AppError, Result } from '@ott/kernel';
import type { DirectoryEvent, DirectoryWriter } from './ports.js';

export interface RecordDirectoryEventPorts {
  readonly directory: DirectoryWriter;
}

/**
 * Keeps analytics' copy of users and conversations current (D-129). The seam
 * between the SQS entrypoint and the port, as `recordChatEvent` is for the
 * rollups: there is no rule to apply here yet — every snapshot is copied, and
 * the newest one wins inside the adapter.
 */
export const recordDirectoryEvent = (
  ports: RecordDirectoryEventPorts,
  event: DirectoryEvent,
): Promise<Result<'applied' | 'stale', AppError>> => ports.directory.apply(event);
