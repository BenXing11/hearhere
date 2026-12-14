import { config } from '../core/config';
import type { AppSnapshot } from '../core/state';
import type { AppState } from '../core/types';

/**
 * ui renders store snapshots and forwards user actions as callbacks.
 * It owns no app logic. Plain and readable on purpose — the design pass
 * comes in a later stage.
 */
export interface UiHandle {
  video: HTMLVideoElement;
  overlayCanvas: HTMLCanvasElement;
  stage: HTMLElement;
  frame: HTMLElement;
  render(snap: AppSnapshot): void;
  onScan(cb: () => void): void;
  onCameraChange(cb: (deviceId: string) => void): void;
  onDebugToggle(cb: (on: boolean) => void): void;
  onRetry(cb: () => void): void;
  onMouseModeToggle(cb: (on: boolean) => void): void;
  onFrameMouseMove(cb: (clientX: number, clientY: number) => void): void;
  onFrameMouseLeave(cb: () => void): void;
}

export function createUi(root: HTMLElement): UiHandle {
  root.innerHTML = `
    <header class="topbar">
      <h1>HearHere</h1>
      <span class="tag">stage 2 &middot; point &amp; speak</span>
    </header>
    <div class="controls">
      <label class="field">Camera
        <select id="cameraSelect"><option value="">Requesting&hellip;</option></select>
      </label>
      <button id="scanBtn" type="button" disabled>Scan&nbsp;<kbd>Space</kbd></button>
      <label class="field"><input id="debugToggle" type="checkbox" /> Debug</label>
      <span id="status" class="status">Starting&hellip;</span>
      <span id="resolution" class="resolution"></span>
    </div>
    <div id="errorBanner" class="errorBanner" hidden>
      <span id="errorText"></span>
      <button id="retryBtn" type="button">Try again</button>
    </div>
    <div id="stage" class="stage">
      <div id="frame" class="frame">
        <video id="video" autoplay muted playsinline></video>
        <canvas id="overlay"></canvas>
      </div>
    </div>
    <section id="debugPanel" class="debugPanel" hidden>
      <label class="field"><input id="mouseModeToggle" type="checkbox" /> Mouse as fingertip (debug)</label>
      <div id="debugStats" class="debugStats">No scan yet.</div>
      <canvas id="processedView"></canvas>
    </section>
  `;

  function byId<T extends HTMLElement>(id: string): T {
    const el = root.querySelector<HTMLElement>(`#${id}`);
    if (!el) throw new Error(`UI element #${id} is missing.`);
    return el as T;
  }

  const video = byId<HTMLVideoElement>('video');
  const overlayCanvas = byId<HTMLCanvasElement>('overlay');
  const stage = byId<HTMLElement>('stage');
  const frame = byId<HTMLElement>('frame');
  const cameraSelect = byId<HTMLSelectElement>('cameraSelect');
  const scanBtn = byId<HTMLButtonElement>('scanBtn');
  const debugToggle = byId<HTMLInputElement>('debugToggle');
  const status = byId<HTMLElement>('status');
  const resolution = byId<HTMLElement>('resolution');
  const errorBanner = byId<HTMLElement>('errorBanner');
  const errorText = byId<HTMLElement>('errorText');
  const retryBtn = byId<HTMLButtonElement>('retryBtn');
  const debugPanel = byId<HTMLElement>('debugPanel');
  const debugStats = byId<HTMLElement>('debugStats');
  const processedView = byId<HTMLCanvasElement>('processedView');
  const mouseModeToggle = byId<HTMLInputElement>('mouseModeToggle');

  let lastDevices: MediaDeviceInfo[] | null = null;

  function statusText(snap: AppSnapshot): string {
    const engine =
      snap.ocrProgress !== null
        ? `Loading OCR engine… ${Math.round(snap.ocrProgress * 100)}%`
        : null;
    if (snap.state === 'scanning') return engine ? `${engine} — scan queued` : 'Scanning…';
    if (engine) return engine;
    switch (snap.state) {
      case 'idle':
        return 'Requesting camera…';
      case 'live':
        return 'Live — hold a page under the camera';
      case 'ready': {
        const n = snap.words.length;
        const secs = snap.scan ? ` · ${(snap.scan.ocrMs / 1000).toFixed(1)} s` : '';
        const turned =
          snap.scan && snap.scan.orientationQuarterTurns > 0
            ? ` · rotated ${(snap.scan.orientationQuarterTurns * 90) % 360}°`
            : '';
        return `Ready · ${n} word${n === 1 ? '' : 's'}${secs}${turned}`;
      }
      case 'hovering':
        return 'Pointing — rest a fingertip under a word';
      case 'committing':
        return 'Holding…';
      case 'speaking':
        return 'Speaking…';
      case 'error':
        return 'Camera not running';
      default:
        return '';
    }
  }

  function render(snap: AppSnapshot): void {
    // Scan button: armed whenever the camera is running.
    const armed: AppState[] = ['live', 'ready', 'hovering', 'committing', 'speaking'];
    scanBtn.disabled = !armed.includes(snap.state);

    status.textContent = statusText(snap);
    resolution.textContent = snap.camera
      ? `camera ${snap.camera.width} × ${snap.camera.height}`
      : '';

    // Camera picker: rebuild only when the device list changes.
    if (snap.devices !== lastDevices) {
      lastDevices = snap.devices;
      cameraSelect.replaceChildren(
        ...snap.devices.map((d, i) => {
          const opt = document.createElement('option');
          opt.value = d.deviceId;
          opt.textContent = d.label || `Camera ${i + 1}`;
          return opt;
        }),
      );
    }
    const current = snap.camera?.deviceId ?? '';
    if (current && cameraSelect.value !== current) cameraSelect.value = current;

    // Error banner (shown for camera problems and failed scans alike).
    errorBanner.hidden = !snap.error;
    if (snap.error) errorText.textContent = snap.error;
    retryBtn.hidden = snap.state !== 'error';

    // Debug panel: stats plus the processed frame OCR actually saw.
    debugPanel.hidden = !snap.debug;
    if (snap.debug) {
      debugStats.textContent = snap.scan
        ? `OCR ${Math.round(snap.scan.ocrMs)} ms · grayscale ${Math.round(snap.scan.preprocessMs)} ms · kept ${snap.scan.kept} · dropped ${snap.scan.dropped} · orientation ${(snap.scan.orientationQuarterTurns * 90) % 360}° · attempts ${snap.scan.attempts}`
        : 'No scan yet.';
      const source = snap.processedFrame;
      if (source) {
        if (processedView.width !== source.width || processedView.height !== source.height) {
          processedView.width = source.width;
          processedView.height = source.height;
        }
        processedView.style.maxWidth = `min(${config.debug.previewMaxWidthPx}px, 100%)`;
        const ctx = processedView.getContext('2d');
        ctx?.drawImage(source, 0, 0);
      }
    }
  }

  return {
    video,
    overlayCanvas,
    stage,
    frame,
    render,
    onScan: (cb: () => void): void => {
      scanBtn.addEventListener('click', () => cb());
    },
    onCameraChange: (cb: (deviceId: string) => void): void => {
      cameraSelect.addEventListener('change', () => cb(cameraSelect.value));
    },
    onDebugToggle: (cb: (on: boolean) => void): void => {
      debugToggle.addEventListener('change', () => cb(debugToggle.checked));
    },
    onRetry: (cb: () => void): void => {
      retryBtn.addEventListener('click', () => cb());
    },
    onMouseModeToggle: (cb: (on: boolean) => void): void => {
      mouseModeToggle.addEventListener('change', () => cb(mouseModeToggle.checked));
    },
    onFrameMouseMove: (cb: (clientX: number, clientY: number) => void): void => {
      frame.addEventListener('mousemove', (e) => cb(e.clientX, e.clientY));
    },
    onFrameMouseLeave: (cb: () => void): void => {
      frame.addEventListener('mouseleave', () => cb());
    },
  };
}
