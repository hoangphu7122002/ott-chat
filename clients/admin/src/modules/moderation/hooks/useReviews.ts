import { useCallback, useRef, useState } from 'react';
import { applyDecision, parseReviews, revert } from '@admin/modules/moderation/model/triage';
import type { Review, ReviewMap, Snapshot } from '@admin/modules/moderation/model/triage';

const STORAGE_KEY = 'ott-admin-moderation-reviews-v1';

function read(): ReviewMap {
  try {
    return parseReviews(window.localStorage.getItem(STORAGE_KEY));
  } catch {
    return {};
  }
}

function write(reviews: ReviewMap): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(reviews));
  } catch {
    // Private window or full storage: the reviews live for this tab only.
  }
}

/**
 * The reviewer's own approve/reject marks, kept in `localStorage` because the
 * server has nothing to hold them (see `model/triage.ts`). `apply` hands back
 * the snapshot that `undo` needs.
 */
export function useReviews(): {
  readonly reviews: ReviewMap;
  readonly apply: (ids: readonly string[], review: Review) => Snapshot;
  readonly undo: (snapshot: Snapshot) => void;
} {
  const [reviews, setReviews] = useState<ReviewMap>(read);
  // Two actions in one tick (a key repeat) must each see the other's result.
  const latest = useRef(reviews);

  const commit = useCallback((next: ReviewMap) => {
    latest.current = next;
    setReviews(next);
    write(next);
  }, []);

  const apply = useCallback(
    (ids: readonly string[], review: Review): Snapshot => {
      const { next, undo } = applyDecision(latest.current, ids, review);
      commit(next);
      return undo;
    },
    [commit],
  );

  const undo = useCallback(
    (snapshot: Snapshot) => {
      commit(revert(latest.current, snapshot));
    },
    [commit],
  );

  return { reviews, apply, undo };
}
