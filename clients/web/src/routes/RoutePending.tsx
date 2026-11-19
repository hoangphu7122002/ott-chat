import { useI18n } from '@web/shared/i18n';
import { Spinner } from '@web/shared/ui';

/**
 * What a route shows while its chunk downloads. The router only mounts it after
 * `defaultPendingMs` and then keeps it for `defaultPendingMinMs` (router.tsx), so
 * a chunk that arrives quickly never flashes it. A spinner and not a skeleton: it
 * stands in for every lazy route, so it cannot be shaped like any one of them.
 */
export function RoutePending() {
  const { t } = useI18n();
  return (
    <div
      role="status"
      aria-busy="true"
      className="flex h-full min-h-40 items-center justify-center text-text-secondary"
    >
      <span className="sr-only">{t('route.loading')}</span>
      <Spinner className="h-6 w-6" />
    </div>
  );
}
