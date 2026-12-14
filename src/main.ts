import './styles.css';
import { config } from './core/config';
import { describeCameraError, listCameras, openCamera } from './core/camera';
import { initOcr, scanFrame } from './core/ocr';
import {
  advancePointing,
  createPointingState,
  type PointingParams,
  type PointingState,
} from './core/pointing';
import { initSpeech, speakWord, unlockSpeech } from './core/speech';
import { createStore } from './core/state';
import type { AppState, FingertipSample, PointingFrame } from './core/types';
import { handVisible, initTracking, startTrackingLoop, trackingDelegate } from './core/tracking';
import { createUi } from './ui/ui';
import { VideoOverlay } from './ui/overlay';

const app = document.getElementById('app');
if (!app) throw new Error('#app is missing from index.html');

const ui = createUi(app);
const store = createStore();
const overlay = new VideoOverlay(ui.stage, ui.frame, ui.video, ui.overlayCanvas);

let currentStream: MediaStream | null = null;
let requestedDeviceId: string | undefined;

store.subscribe((snap) => {
  ui.render(snap);
  overlay.render(snap.words, snap.debug);
});

/* Pointing ---------------------------------------------------------------- */

const pointingParams: PointingParams = {
  dwellMs: config.pointing.dwellMs,
  maxSpeedPxPerSec: config.pointing.maxSpeedPxPerSec,
  speedRefWidthPx: config.pointing.speedRefWidthPx,
  speedWindowMs: config.pointing.speedWindowMs,
  maxDistanceHeights: config.pointing.maxDistanceHeights,
  belowToleranceHeights: config.pointing.belowToleranceHeights,
  hysteresisMarginHeights: config.pointing.hysteresisMarginHeights,
  displaySmoothing: config.pointing.displaySmoothing,
};

let pointing: PointingState = createPointingState();
let lastFrame: PointingFrame | null = null;
let speechActive = false;
let mouseMode = false;
let trackingFps = 0;

/** Feed one raw fingertip sample (hand or debug mouse) through pointing. */
function feedPointing(sample: FingertipSample): void {
  const snap = store.get();
  const running: AppState[] = ['ready', 'hovering', 'committing', 'speaking'];
  if (!running.includes(snap.state)) return; // no stable word set to point at
  const outcome = advancePointing(pointing, sample, snap.words, ui.video.videoWidth, pointingParams);
  pointing = outcome.state;
  lastFrame = outcome.frame;
  overlay.renderPointing(outcome.frame, debugLine(outcome.frame));
  for (const ev of outcome.events) {
    if (ev.type === 'commit') onCommit(ev.index);
  }
  syncPointingLabel();
}

function debugLine(frame: PointingFrame): string {
  const parts = [
    store.get().state,
    `${trackingFps} fps`,
    `${Math.round(frame.speed)} px/s`,
    `dwell ${frame.dwellProgress.toFixed(2)}`,
  ];
  const delegate = trackingDelegate();
  if (delegate) parts.push(delegate);
  if (mouseMode) parts.push('mouse');
  return parts.join(' · ');
}

function onCommit(index: number): void {
  const word = store.get().words[index];
  if (!word) return;
  speakWord(word.text, {
    onStart: () => {
      speechActive = true;
      store.set({ state: 'speaking' });
    },
    onEnd: () => {
      speechActive = false;
      syncPointingLabel();
    },
  });
}

/** Keep the store's state label in step with pointing and speech. */
function syncPointingLabel(): void {
  const snap = store.get();
  const family: AppState[] = ['ready', 'hovering', 'committing', 'speaking'];
  if (!family.includes(snap.state)) return; // camera boot, scanning and errors own the state
  let label: AppState = 'ready';
  if (speechActive) {
    label = 'speaking';
  } else if (lastFrame && lastFrame.activeIndex !== null) {
    label = lastFrame.dwellProgress > 0 ? 'committing' : 'hovering';
  }
  if (label !== snap.state) store.set({ state: label });
}

/* Camera ------------------------------------------------------------------ */

async function startCamera(deviceId?: string): Promise<void> {
  requestedDeviceId = deviceId;
  pointing = createPointingState();
  store.set({
    state: 'idle',
    error: null,
    camera: null,
    words: [],
    scan: null,
    processedFrame: null,
  });
  try {
    const cam = await openCamera(deviceId);
    // Keep the old stream running until the new one is ready, then swap.
    currentStream?.getTracks().forEach((t) => t.stop());
    currentStream = cam.stream;
    ui.video.srcObject = cam.stream;
    void ui.video.play().catch(() => undefined);
    store.set({
      state: 'live',
      camera: {
        deviceId: cam.deviceId,
        label: cam.label,
        width: cam.width,
        height: cam.height,
      },
    });
    void refreshDevices();
    void ensureTracking();
  } catch (err) {
    currentStream = null;
    ui.video.srcObject = null;
    store.set({ state: 'error', error: describeCameraError(err) });
  }
}

async function refreshDevices(): Promise<void> {
  try {
    store.set({ devices: await listCameras() });
  } catch {
    // Picker stays as-is; labels may be unavailable.
  }
}

/* Scan -------------------------------------------------------------------- */

async function scan(): Promise<void> {
  const snap = store.get();
  const armed: AppState[] = ['live', 'ready', 'hovering', 'committing', 'speaking'];
  if (!armed.includes(snap.state)) return;
  unlockSpeech(); // the first Scan gesture also unlocks speechSynthesis
  if (handVisible(config.tracking.presenceHoldMs)) {
    store.set({ error: 'A hand is in view — move it out of the camera, then press Scan.' });
    return;
  }
  store.set({ state: 'scanning', error: null });
  try {
    await initOcr((progress) => store.set({ ocrProgress: progress }));
    store.set({ ocrProgress: null });
    const outcome = await scanFrame(ui.video);
    pointing = createPointingState(); // fresh words, fresh pointing
    store.set({
      state: 'ready',
      words: outcome.words,
      scan: outcome.stats,
      processedFrame: outcome.processed,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    store.set({
      state: 'live',
      words: [],
      scan: null,
      processedFrame: null,
      error: `Scan failed — ${message}. Hold the page flat under the camera and try again.`,
    });
  }
}

/* Tracking ---------------------------------------------------------------- */

let trackingStarted = false;

async function ensureTracking(): Promise<void> {
  if (trackingStarted) return;
  trackingStarted = true;
  try {
    await initTracking();
    startTrackingLoop(ui.video, onHandSample, (fps) => {
      trackingFps = fps;
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    store.set({
      error: `Hand tracking failed to load — pointing is disabled. ${message}`,
    });
  }
}

function onHandSample(sample: FingertipSample): void {
  if (mouseMode) return; // the debug mouse drives pointing instead
  feedPointing(sample);
}

/* Wiring ------------------------------------------------------------------ */

ui.onScan(() => void scan());
ui.onCameraChange((deviceId) => void startCamera(deviceId || undefined));
ui.onDebugToggle((on) => store.set({ debug: on }));
ui.onRetry(() => void startCamera(requestedDeviceId));

// Mouse-as-fingertip (debug): same pointing logic, no hand needed.
ui.onMouseModeToggle((on) => {
  mouseMode = on;
  if (!on) feedPointing({ t: performance.now(), present: false, x: 0, y: 0 });
});
ui.onFrameMouseMove((clientX, clientY) => {
  if (!mouseMode) return;
  const p = overlay.mapClientToCamera(clientX, clientY);
  if (p) feedPointing({ t: performance.now(), present: true, x: p.x, y: p.y });
});
ui.onFrameMouseLeave(() => {
  if (mouseMode) feedPointing({ t: performance.now(), present: false, x: 0, y: 0 });
});

// Spacebar scans, unless the user is operating a form control.
window.addEventListener('keydown', (e) => {
  if (e.code !== 'Space' || e.repeat) return;
  const target = e.target instanceof HTMLElement ? e.target : null;
  if (target && (target.tagName === 'SELECT' || (target.tagName === 'INPUT' && target instanceof HTMLInputElement && target.type === 'checkbox'))) return;
  const snap = store.get();
  const armed: AppState[] = ['live', 'ready', 'hovering', 'committing', 'speaking'];
  if (armed.includes(snap.state)) {
    e.preventDefault();
    void scan();
  }
});

// Geometry follows the video's own resolution reports.
ui.video.addEventListener('loadedmetadata', () => overlay.syncFromVideo());
ui.video.addEventListener('resize', () => overlay.syncFromVideo());

// Cameras can appear/disappear (DroidCam starting up, USB plugs).
navigator.mediaDevices?.addEventListener('devicechange', () => void refreshDevices());

/* Boot -------------------------------------------------------------------- */

initSpeech();

void initOcr((progress) => store.set({ ocrProgress: progress })).catch((err) => {
  console.error('OCR engine failed to load', err);
  store.set({
    ocrProgress: null,
    error: 'The OCR engine failed to load. It downloads once and then caches — check your connection and reload.',
  });
});

void startCamera();
