/** A grey bar standing where text will be. Decorative: the surrounding region says "loading". */
export function Skeleton({ className = 'w-24' }: { readonly className?: string }) {
  return (
    <span
      aria-hidden="true"
      className={`inline-block h-4 max-w-full animate-pulse rounded-field bg-surface-hover align-middle motion-reduce:animate-none ${className}`}
    />
  );
}
