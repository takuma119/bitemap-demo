import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';

import { App } from './App';
import { shouldShowDevPhone } from './dev-phone/detect';
import { AppProviders } from './lib/providers';
import { registerServiceWorker } from './pwa/register';

/** `window.self === window.top`, guarded for sandboxed frames that throw. */
function isTopWindow(): boolean {
  try {
    return window.self === window.top;
  } catch {
    return false;
  }
}

// Dev preview framing (iframe or explicit opt-in): simulate real iOS safe
// areas from the first paint, before any app code runs. Production builds
// drop this whole block because `import.meta.env.DEV` is statically false.
if (import.meta.env.DEV) {
  const params = new URLSearchParams(window.location.search);
  if (params.get('dev_phone') === '1' || !isTopWindow()) {
    document.documentElement.dataset.devPhone = '1';
  }
}

async function bootstrap(): Promise<void> {
  const rootElement = document.getElementById('root');
  if (!rootElement) {
    throw new Error('Root element #root is missing from index.html');
  }
  const root = createRoot(rootElement);

  // Dev-only iPhone preview shell: on a desktop top window it wraps the app
  // in a phone frame instead. The dynamic import (plus the DEV guard) keeps
  // the whole dev-phone directory out of production bundles, and the outer
  // shell never registers the service worker or mounts the app providers.
  if (import.meta.env.DEV) {
    const showShell = shouldShowDevPhone({
      isDev: import.meta.env.DEV,
      isTopWindow: isTopWindow(),
      viewportWidth: window.innerWidth,
      search: window.location.search,
      pathname: window.location.pathname,
    });
    if (showShell) {
      // Windows dev hosts get the lightweight view-only shell; the full
      // reviewer shell (and everything it imports) never loads there.
      const viewOnly = typeof __DEV_PHONE_VIEW_ONLY__ !== 'undefined' && __DEV_PHONE_VIEW_ONLY__;
      if (viewOnly) {
        const { DevPhoneViewShell } = await import('./dev-phone/DevPhoneViewShell');
        root.render(
          <StrictMode>
            <DevPhoneViewShell />
          </StrictMode>,
        );
        return;
      }
      const { DevPhoneShell } = await import('./dev-phone/DevPhoneShell');
      root.render(
        <StrictMode>
          <DevPhoneShell />
        </StrictMode>,
      );
      return;
    }
  }

  registerServiceWorker();
  root.render(
    <StrictMode>
      <AppProviders>
        <App />
      </AppProviders>
    </StrictMode>,
  );
}

void bootstrap();
