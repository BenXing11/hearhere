import { useSyncExternalStore } from 'react';
import { controller, store } from './controller';
import './ErrorBanner.css';

/** Camera problems and failed scans alike, with a retry when fatal. */
export function ErrorBanner() {
  const snap = useSyncExternalStore(store.subscribe, store.get);
  return (
    <div id="errorBanner" className="errorBanner" hidden={!snap.error}>
      <span id="errorText">{snap.error}</span>
      <button id="retryBtn" type="button" hidden={snap.state !== 'error'} onClick={() => controller.retry()}>
        Try again
      </button>
    </div>
  );
}
