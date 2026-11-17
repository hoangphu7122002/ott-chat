import { Skeleton, SkeletonGroup } from '@web/shared/ui/Skeleton';

/**
 * Skeletons with the same box as the rows they stand in for, so the data
 * landing moves nothing. Each height is the real row's, not a guess:
 *
 * - conversation row: `min-h-tap` + `py-2.5` around a 48px avatar → 68px;
 * - person row: `py-2` around a 44px action → 60px;
 * - stat tile: label + figure + delta line inside `p-4`;
 * - chart card: title line + the 8.5rem plot area (readout row + `h-28` plot).
 */

const CONVERSATION_ROWS = 7;

/** The conversation list while the first answer is on its way. */
export function ConversationListSkeleton({ label }: { readonly label: string }) {
  return (
    <SkeletonGroup label={label} className="py-1">
      {Array.from({ length: CONVERSATION_ROWS }, (_, index) => (
        <div key={index} className="flex min-h-tap items-center gap-3 px-pane-x py-2.5">
          <Skeleton shape="circle" className="h-avatar-lg w-avatar-lg" />
          <span className="flex min-w-0 flex-1 flex-col gap-2">
            <span className="flex items-center justify-between gap-6">
              <Skeleton className={`h-3.5 ${index % 2 === 0 ? 'w-2/5' : 'w-1/3'}`} />
              <Skeleton className="h-3 w-8" />
            </span>
            <Skeleton className={`h-3 ${index % 3 === 0 ? 'w-4/5' : 'w-3/5'}`} />
          </span>
        </div>
      ))}
    </SkeletonGroup>
  );
}

/** A card of person rows (a contact, a request, a blocked person): avatar, name, one action. */
export function PersonListSkeleton({ label, rows = 3 }: { readonly label: string; readonly rows?: number }) {
  return (
    <SkeletonGroup label={label}>
      <ul className="divide-y divide-hairline overflow-hidden rounded-panel border border-hairline bg-panel-bg">
        {Array.from({ length: rows }, (_, index) => (
          <li key={index} className="flex h-[60px] min-w-0 items-center gap-3 px-4">
            <Skeleton shape="circle" className="h-10 w-10" />
            <Skeleton className={`h-3.5 ${index % 2 === 0 ? 'w-2/5' : 'w-1/3'}`} />
            <Skeleton className="ml-auto h-3.5 w-16" />
          </li>
        ))}
      </ul>
    </SkeletonGroup>
  );
}

/** One headline figure: same padding and line boxes as `StatTile`. */
export function StatTileSkeleton() {
  return (
    <div aria-hidden="true" className="min-w-0 rounded-panel border border-hairline bg-panel-bg p-4">
      <span className="flex h-[19px] items-center">
        <Skeleton className="h-3 w-1/2" />
      </span>
      <span className="mt-1 flex h-[38px] items-center">
        <Skeleton shape="block" className="h-7 w-1/3" />
      </span>
      <span className="mt-1 flex h-[19px] items-center">
        <Skeleton className="h-3 w-2/3" />
      </span>
    </div>
  );
}

/** A chart card's title and plot area. */
export function ChartCardSkeleton() {
  return (
    <div aria-hidden="true" className="min-w-0 rounded-panel border border-hairline bg-panel-bg p-4">
      <Skeleton className="h-4 w-1/2" />
      <Skeleton shape="block" className="mt-4 h-[8.5rem] w-full" />
    </div>
  );
}
