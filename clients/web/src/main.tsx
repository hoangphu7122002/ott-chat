import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { startPrewarm } from '@web/api/prewarm';
import { getConfig } from '@web/configs';
import { getFeatureFlags } from '@web/configs/feature-flags.config';
import { installChunkReload } from '@web/routes/chunkReload';
import './styles/index.css';

const container = document.getElementById('root');
if (!container) {
  throw new Error('#root element not found in index.html');
}

// A chunk deleted by a deploy while this tab was open: one reload, see routes/chunkReload.ts.
installChunkReload();

const root = createRoot(container);

/**
 * A throw during the first render — most often a missing `VITE_*` variable,
 * which `readConfig` refuses to start without — used to leave a blank white page
 * and the message only in the console. That is indistinguishable from "the dev
 * server is not running", and it cost an afternoon once.
 *
 * So the failure renders. Whatever went wrong is on screen, in the place the
 * person is already looking.
 */
try {
  root.render(
    <StrictMode>
      <App />
    </StrictMode>,
  );
  // Once per page load, after the first render has been handed to React: wakes
  // each backend function's Lambda with an anonymous request. See api/prewarm.ts.
  startPrewarm({
    enabled: import.meta.env.PROD,
    apiBaseUrl: getConfig().apiBaseUrl,
    flags: getFeatureFlags(),
    storage: sessionStorageOrNull(),
  });
} catch (cause) {
  console.error(cause);
  root.render(
    <div style={{ font: '14px/1.6 ui-monospace, monospace', padding: '2rem', maxWidth: '44rem' }}>
      <h1 style={{ font: '600 16px/1.4 system-ui', marginBottom: '0.75rem' }}>The app could not start</h1>
      <pre style={{ whiteSpace: 'pre-wrap', color: '#b91c1c', margin: 0 }}>
        {cause instanceof Error ? cause.message : String(cause)}
      </pre>
    </div>,
  );
}

function sessionStorageOrNull(): Storage | null {
  try {
    return window.sessionStorage;
  } catch {
    return null;
  }
}
