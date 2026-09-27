/**
 * FR-3.2, FR-4.2: "scrolling up loads the previous 50 messages". Pure, so the
 * two decisions the pane makes on every scroll event can be tested without a
 * DOM: whether to fetch the page before, and where to put the scroll position
 * once that page has been prepended.
 */

/** How close to the top, in px, counts as "scrolled to the top". */
export const LOAD_OLDER_THRESHOLD_PX = 48;

export function shouldLoadOlder(scrollTop: number, hasMore: boolean, loading: boolean): boolean {
  return hasMore && !loading && scrollTop <= LOAD_OLDER_THRESHOLD_PX;
}

/**
 * Prepending a page grows the content above the reader. Without this the
 * browser keeps `scrollTop` where it was, which after the prepend shows the
 * *new* top of the list, so the reader loses their place and lands at the
 * threshold again. Keeping the same distance from the bottom keeps the same
 * message under their eyes.
 */
export function scrollTopAfterPrepend(
  previousHeight: number,
  newHeight: number,
  previousTop: number,
): number {
  return Math.max(0, newHeight - previousHeight + previousTop);
}

/** Near enough to the bottom that a new message should keep the pane pinned there. */
export function isNearBottom(scrollTop: number, clientHeight: number, scrollHeight: number): boolean {
  return scrollHeight - (scrollTop + clientHeight) <= LOAD_OLDER_THRESHOLD_PX;
}
