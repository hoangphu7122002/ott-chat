import { coverPresence } from '@web/shared/model/cover';

/**
 * The band at the top of a profile card (D-167): the person's cover photo when
 * they have one, the brand wash it always was when they do not. One component
 * for your own profile and for anyone else's, so the two cannot disagree.
 *
 * With a cover it is exactly 3:1 — the shape the cover was cropped to, so what
 * the person framed is what everyone sees, and on a 390 px phone it is a 130 px
 * band, never taller than the card is wide. Without one it keeps the flat
 * height the caller passes (`flatClassName`), so nothing about today's layout
 * changes for the people who never add a cover.
 *
 * Decorative (`aria-hidden`): the cover says nothing the name does not. The
 * flat colour is drawn underneath the picture, so a URL that fails to load
 * leaves the wash rather than a broken-image icon (the avatar's rule).
 */
export function CoverBanner({
  coverUrl,
  flatClassName,
}: {
  readonly coverUrl: string | null | undefined;
  /** The flat band's height, e.g. `h-28`. */
  readonly flatClassName: string;
}) {
  const url = coverPresence(coverUrl);
  return (
    <div
      aria-hidden="true"
      data-testid="cover-banner"
      className={`relative w-full overflow-hidden bg-accent-soft ${url === null ? flatClassName : 'aspect-[3/1]'}`}
    >
      {url !== null && (
        <img
          key={url}
          src={url}
          alt=""
          draggable={false}
          onError={(event) => {
            event.currentTarget.style.display = 'none';
          }}
          className="absolute inset-0 size-full object-cover"
        />
      )}
    </div>
  );
}
