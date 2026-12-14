import { useSyncExternalStore, useState } from 'react';
import { languages } from '../../shared/languages.mjs';
import { controller, store } from './controller';
import { scanArmed, statusText } from './status';
import './Controls.css';

/**
 * The control bar: scan, language, mode switch, debug toggle, camera
 * picker, status and resolution. Renders the store; every interaction
 * is a single controller action.
 */
export function Controls() {
  const snap = useSyncExternalStore(store.subscribe, store.get);
  const [language, setLanguage] = useState(controller.getLanguage());

  return (
    <div className="controls">
      {snap.demo ? null : (
        <label className="field">
          Camera
          {snap.devices.length === 0 ? (
            <select value="">
              <option value="">Requesting&hellip;</option>
            </select>
          ) : (
            <select
              value={snap.camera?.deviceId ?? ''}
              onChange={(e) => controller.selectCamera(e.target.value || undefined)}
            >
              {snap.devices.map((d, i) => (
                <option key={d.deviceId} value={d.deviceId}>
                  {d.label || `Camera ${i + 1}`}
                </option>
              ))}
            </select>
          )}
        </label>
      )}
      <button
        id="scanBtn"
        type="button"
        disabled={!scanArmed(snap.state)}
        onClick={() => controller.scan()}
      >
        Scan&nbsp;<kbd>Space</kbd>
      </button>
      <label className="field">
        Language
        <select
          value={language}
          onChange={(e) => {
            setLanguage(e.target.value);
            controller.setLanguage(e.target.value);
          }}
        >
          {languages.map((l) => (
            <option key={l.id} value={l.id}>
              {l.label}
            </option>
          ))}
        </select>
      </label>
      <button id="modeBtn" className="modeBtn" type="button" onClick={() => controller.switchMode()}>
        {snap.demo ? 'Use my camera' : 'Back to demo page'}
      </button>
      <label className="field">
        <input
          id="debugToggle"
          type="checkbox"
          checked={snap.debug}
          onChange={(e) => controller.setDebug(e.target.checked)}
        />
        Debug
      </label>
      <span id="status" className="status">
        {statusText(snap)}
      </span>
      <span id="resolution" className="resolution">
        {snap.camera ? `camera ${snap.camera.width} × ${snap.camera.height}` : ''}
      </span>
    </div>
  );
}
