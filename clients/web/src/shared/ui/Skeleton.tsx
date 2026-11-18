import type { ReactNode } from 'react';

/**
 * A placeholder block shaped like the thing that is about to arrive.
 *
 * Plain and token-based on purpose: `bg-hairline` is the one existing neutral
 * that reads on both `panel-bg` and `thread-bg`, and the pulse is Tailwind's own
 * `animate-pulse`, switched off under `prefers-reduced-motion` so a person who
 * asked for no motion gets a still grey shape, which still says "loading".
 *
 * Decorative (`aria-hidden`): the group that holds it carries the one spoken
 * "loading" (see {@link SkeletonGroup}), so a screen reader is not read twelve
 * empty boxes.
 */
export interface SkeletonProps {
  /** Size and position utilities, e.g. `h-4 w-1/2`. The corner shape comes from `shape`. */
  readonly className?: string;
  readonly shape?: 'bar' | 'circle' | 'block';
}

const SHAPE_CLASS = {
  bar: 'rounded-pill',
  circle: 'rounded-pill',
  block: 'rounded-panel',
} as const;

export function Skeleton({ className = '', shape = 'bar' }: SkeletonProps) {
  return (
    <span
      aria-hidden="true"
      className={`block shrink-0 animate-pulse bg-hairline motion-reduce:animate-none ${SHAPE_CLASS[shape]} ${className}`}
    />
  );
}

export interface SkeletonGroupProps {
  /** The spoken status — already translated. It is visually hidden, not dropped. */
  readonly label: string;
  readonly className?: string;
  readonly children: ReactNode;
}

/**
 * The wrapper that makes a set of {@link Skeleton}s one announced state:
 * `role="status"` + `aria-busy`, with the label present as `sr-only` text. The
 * label stays in the DOM (rather than `aria-label`) so a test that looks for
 * the old "Loading conversations…" text still finds it.
 *
 * Give the children the same box as the real rows and nothing moves when the
 * data lands.
 */
export function SkeletonGroup({ label, className = '', children }: SkeletonGroupProps) {
  return (
    <div role="status" aria-busy="true" className={className}>
      <span className="sr-only">{label}</span>
      {children}
    </div>
  );
}
