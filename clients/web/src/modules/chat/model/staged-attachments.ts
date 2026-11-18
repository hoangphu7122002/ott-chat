/**
 * The files a reader has picked but not yet sent: each is uploaded as soon as
 * it is chosen (so the slow part is done by the time they press Send), shown as
 * a chip with its progress, and can be removed until then. Pure reducer
 * (ADR-007 §1); `Composer` only dispatches into it.
 *
 * A late result for a chip that was removed — or for a conversation that was
 * switched away from, which clears the list — finds no id and is dropped, so
 * nothing needs cancelling for the screen to stay right.
 */
import type { MediaDto } from '@chat/contract/api/message';
import type { MediaKind } from '@chat/contract/api/media';
import type { FailureText } from '@web/shared/i18n';

export type StagedAttachment =
  | {
      readonly id: string;
      readonly fileName: string;
      readonly status: 'uploading';
      /** 0–100, or `null` before the first progress event. */
      readonly percent: number | null;
    }
  | {
      readonly id: string;
      readonly fileName: string;
      readonly status: 'ready';
      readonly media: MediaDto;
      readonly kind: MediaKind;
    }
  | {
      readonly id: string;
      readonly fileName: string;
      readonly status: 'error';
      readonly message: FailureText;
    };

export type StagedAction =
  | { readonly type: 'add'; readonly id: string; readonly fileName: string }
  | { readonly type: 'progress'; readonly id: string; readonly percent: number }
  | { readonly type: 'ready'; readonly id: string; readonly media: MediaDto; readonly kind: MediaKind }
  | { readonly type: 'failed'; readonly id: string; readonly message: FailureText }
  | { readonly type: 'remove'; readonly id: string }
  | { readonly type: 'clear' };

export function percentOf(loadedBytes: number, totalBytes: number): number {
  return Math.min(100, Math.max(0, Math.round((loadedBytes / Math.max(totalBytes, 1)) * 100)));
}

export function stagedReducer(
  list: readonly StagedAttachment[],
  action: StagedAction,
): readonly StagedAttachment[] {
  switch (action.type) {
    case 'add':
      return [...list, { id: action.id, fileName: action.fileName, status: 'uploading', percent: null }];
    case 'progress':
      return list.map((item) =>
        item.id === action.id && item.status === 'uploading' ? { ...item, percent: action.percent } : item,
      );
    case 'ready':
      return list.map((item) =>
        item.id === action.id && item.status === 'uploading'
          ? { id: item.id, fileName: item.fileName, status: 'ready', media: action.media, kind: action.kind }
          : item,
      );
    case 'failed':
      return list.map((item) =>
        item.id === action.id && item.status === 'uploading'
          ? { id: item.id, fileName: item.fileName, status: 'error', message: action.message }
          : item,
      );
    case 'remove':
      return list.filter((item) => item.id !== action.id);
    case 'clear':
      return [];
  }
}

export function readyAttachments(
  list: readonly StagedAttachment[],
): readonly Extract<StagedAttachment, { status: 'ready' }>[] {
  return list.filter(
    (item): item is Extract<StagedAttachment, { status: 'ready' }> => item.status === 'ready',
  );
}

/**
 * Send is possible when nothing is still uploading (a half-uploaded file would
 * be silently left behind) and there is something to send. A failed chip does
 * not block: the reader can send the rest or remove it.
 */
export function canSendStaged(list: readonly StagedAttachment[], hasText: boolean): boolean {
  if (list.some((item) => item.status === 'uploading')) return false;
  return hasText || readyAttachments(list).length > 0;
}
