import { useEffect } from 'react';
import { useConnectionStore } from '@web/stores/connectionStore';
import { useI18n } from '@web/shared/i18n';
import { RESTORED_VISIBLE_MS } from '@web/shared/layouts/connection';
import type { ConnectionPhase } from '@web/shared/layouts/connection';
import { Spinner } from '@web/shared/ui/Spinner';

/**
 * Feeds the browser's side of the connection into the store (the socket's side
 * is fed by `useChatSocket`) and runs the one timer the reducer has no clock
 * for: "Reconnected" going away.
 *
 * `online`/`offline` are the browser's *hint* that the network card changed — it
 * can say online while the server is unreachable, which is why the socket is the
 * other half. Read the current value once on mount too, so a page opened while
 * offline does not wait for an event that already happened.
 */
export function useConnectionBanner(): ConnectionPhase {
  const phase = useConnectionStore((state) => state.connection.phase);
  const dispatch = useConnectionStore((state) => state.dispatch);

  useEffect(() => {
    const online = () => {
      dispatch({ type: 'browser-online' });
    };
    const offline = () => {
      dispatch({ type: 'browser-offline' });
    };
    dispatch({ type: navigator.onLine === false ? 'browser-offline' : 'browser-online' });
    window.addEventListener('online', online);
    window.addEventListener('offline', offline);
    return () => {
      window.removeEventListener('online', online);
      window.removeEventListener('offline', offline);
    };
  }, [dispatch]);

  useEffect(() => {
    if (phase !== 'restored') return;
    const timer = setTimeout(() => {
      dispatch({ type: 'restored-expired' });
    }, RESTORED_VISIBLE_MS);
    return () => {
      clearTimeout(timer);
    };
  }, [phase, dispatch]);

  return phase;
}

/**
 * "Connection lost — retrying…", then "Reconnected" for a moment.
 *
 * The live region is **always in the DOM and starts empty**: a `role="status"`
 * inserted already holding text is announced unreliably, one that is filled
 * after it exists is announced everywhere. Empty, it is zero pixels tall.
 *
 * Not colour alone (WCAG 1.4.1): the offline state has a spinner and the
 * restored state a check mark, and both say what happened in words. Existing
 * tokens only — a dark bar for "lost", the accent for "back".
 */
export function ConnectionBanner() {
  const { t } = useI18n();
  const phase = useConnectionBanner();

  return (
    <div role="status" aria-live="polite" className="shrink-0">
      {phase === 'offline' && (
        <div className="flex items-center justify-center gap-2 bg-text-primary px-pane-x py-1.5 text-center text-sm font-medium text-panel-bg">
          <Spinner />
          <span>{t('connection.offline')}</span>
        </div>
      )}
      {phase === 'restored' && (
        <div className="flex items-center justify-center gap-2 bg-accent px-pane-x py-1.5 text-center text-sm font-medium text-accent-contrast">
          <svg viewBox="0 0 24 24" fill="none" aria-hidden="true" className="h-4 w-4 shrink-0">
            <path
              d="m5 12.5 4.5 4.5L19 7.5"
              stroke="currentColor"
              strokeWidth="2.5"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
          <span>{t('connection.restored')}</span>
        </div>
      )}
    </div>
  );
}
