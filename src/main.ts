import './styles.css';
import { config } from './core/config';
import { describeCameraError, listCameras, openCamera } from './core/camera';
import { requestExplain } from './core/explain';
import { initOcr, scanFrame } from './core/ocr';
import {
  advancePointing,
  createPointingState,
  type PointingParams,
  type PointingState,
} from './core/pointing';
import { hasVoiceFor, initSpeech, speakExplanation, speakWord, unlockSpeech } from './core/speech';
import { createStore } from './core/state';
import type { AppState, FingertipSample, PointingFrame, WordRecord } from './core/types';
import {
  handVisible,
  initTracking,
  startTrackingLoop,
  trackingDelegate,
  type TrackingLoop,
} from './core/tracking';
import { languages } from '../shared/languages.mjs';
import { createUi } from './ui/ui';
import { ExplainCard, type CardPlace } from './ui/card';
import { VideoOverlay } from './ui/overlay';

const app = document.getElementById('app');
if (!app) throw new Error('#app is missing from index.html');

const ui = createUi(app);
const store = createStore();
const overlay = new VideoOverlay(ui.stage, ui.frame, ui.video, ui.overlayCanvas);
const card = new ExplainCard(ui.frame);

/** Demo mode is the default (the deployed site never asks for a
 *  camera); anyone who switches to their camera stays switched. */
type Mode = 'demo' | 'camera';
let mode: Mode = localStorage.getItem('hearhere.mode') === 'camera' ? 'camera' : 'demo';
let language: string = localStorage.getItem('hearhere.lang') ?? languages[0].id;
if (!languages.some((l) => l.id === language)) language = languages[0].id;

let currentStream: MediaStream | null = null;
let requestedDeviceId: string | undefined;
let trackingLoop: TrackingLoop | null = null;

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
  stillMs: config.pointing.stillMs,
  stillRadiusHeights: config.pointing.stillRadiusHeights,
};

let pointing: PointingState = createPointingState();
let lastFrame: PointingFrame | null = null;
let speechActive = false;
let mouseMode = false; // debug checkbox, camera mode only
let trackingFps = 0;

/** The current definition request; anything else makes it stale. */
let defineToken = 0;
let explaining = false;

function frameWidth(): number {
  return mode === 'demo' ? ui.demoPage.naturalWidth : ui.video.videoWidth;
}

/** Feed one raw fingertip sample (hand or demo/debug mouse) through pointing. */
function feedPointing(sample: FingertipSample): void {
  const snap = store.get();
  const running: AppState[] = ['ready', 'hovering', 'committing', 'speaking', 'defining'];
  if (!running.includes(snap.state)) return; // no stable word set to point at
  const prevActive = pointing.activeIndex;
  const outcome = advancePointing(pointing, sample, snap.words, frameWidth(), pointingParams);
  pointing = outcome.state;
  lastFrame = outcome.frame;
  overlay.renderPointing(outcome.frame, debugLine(outcome.frame));
  if (outcome.state.activeIndex !== prevActive) cancelDefine(); // the word changed
  for (const ev of outcome.events) {
    if (ev.type === 'commit') onCommit(ev.index);
    else if (ev.type === 'define') void onDefine(ev.index);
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
  if (mouseMode || mode === 'demo') parts.push('mouse');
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

/* Definition / translation ------------------------------------------------ */

function languageOf(id: string) {
  return languages.find((l) => l.id === id) ?? null;
}

/** Where the card may sit, relative to the word's line, in CSS px. */
function cardPlace(word: WordRecord): CardPlace {
  const frameRect = ui.frame.getBoundingClientRect();
  const lt = overlay.mapCameraToFrame(word.box.x, word.box.y);
  const rb = overlay.mapCameraToFrame(word.box.x + word.box.w, word.box.y + word.box.h);
  return {
    frameW: frameRect.width,
    frameH: frameRect.height,
    lineTop: lt.y,
    lineBottom: rb.y,
    lineLeft: lt.x,
  };
}

async function onDefine(index: number): Promise<void> {
  const snap = store.get();
  const word = snap.words[index];
  const lang = languageOf(language);
  if (!word || !lang) return;
  const token = ++defineToken;
  explaining = true;
  syncPointingLabel();
  card.show(
    { phase: 'loading', word: word.text, languageLabel: lang.label, text: '', code: '', spoken: false },
    cardPlace(word),
  );

  const outcome = await requestExplain(word.text, word.lineText, lang.id);
  if (token !== defineToken) return; // the hand left, the word changed or a scan reset

  explaining = false;
  if (outcome.status !== 'ok') {
    card.show(
      {
        phase: outcome.status,
        word: word.text,
        languageLabel: lang.label,
        text: '',
        code: outcome.message,
        spoken: false,
      },
      cardPlace(word),
    );
    syncPointingLabel();
    return;
  }

  const spoken = hasVoiceFor(lang.speechLang);
  card.show(
    { phase: 'ok', word: word.text, languageLabel: lang.label, text: outcome.text, code: '', spoken },
    cardPlace(word),
  );
  if (spoken) {
    speakExplanation(outcome.text, lang.speechLang, {
      onStart: () => {
        speechActive = true;
        syncPointingLabel();
      },
      onEnd: () => {
        speechActive = false;
        syncPointingLabel();
      },
    });
  }
  syncPointingLabel();
}

/** Cancel the pending definition: hand left, word changed, new scan or mode. */
function cancelDefine(): void {
  defineToken += 1; // any in-flight response becomes stale
  card.hide();
  if (explaining) {
    explaining = false;
    syncPointingLabel();
  }
}

/** Keep the store's state label in step with pointing and speech. */
function syncPointingLabel(): void {
  const snap = store.get();
  const family: AppState[] = ['ready', 'hovering', 'committing', 'speaking', 'defining'];
  if (!family.includes(snap.state)) return; // camera boot, scanning and errors own the state
  let label: AppState = 'ready';
  if (speechActive) {
    label = 'speaking';
  } else if (explaining) {
    label = 'defining';
  } else if (lastFrame && lastFrame.activeIndex !== null) {
    label = lastFrame.dwellProgress > 0 ? 'committing' : 'hovering';
  }
  if (label !== snap.state) store.set({ state: label });
}

/* Camera and demo page ----------------------------------------------------- */

async function startCamera(deviceId?: string): Promise<void> {
  requestedDeviceId = deviceId;
  pointing = createPointingState();
  cancelDefine();
  store.set({
    state: 'idle',
    error: null,
    camera: null,
    words: [],
    scan: null,
    processedFrame: null,
    demo: false,
  });
  try {
    const cam = await openCamera(deviceId);
    // Keep the old stream running until the new one is ready, then swap.
    currentStream?.getTracks().forEach((t) => t.stop());
    currentStream = cam.stream;
    ui.video.srcObject = cam.stream;
    overlay.useVideo();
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

/** Demo mode: the bundled sample page, the mouse as the fingertip. */
function startDemo(): void {
  mode = 'demo';
  localStorage.setItem('hearhere.mode', mode);
  pointing = createPointingState();
  cancelDefine();
  stopTrackingLoop();
  currentStream?.getTracks().forEach((t) => t.stop());
  currentStream = null;
  ui.video.srcObject = null;
  ui.demoPage.src = '/demo/sample-page.png';
  fitDemoImage();
  store.set({
    state: 'live',
    demo: true,
    error: null,
    camera: null,
    words: [],
    scan: null,
    processedFrame: null,
  });
}

/** Fit the overlay to the demo image once it has real dimensions. */
function fitDemoImage(): void {
  const img = ui.demoPage;
  if (img.complete && img.naturalWidth) {
    overlay.syncFromImage(img.naturalWidth, img.naturalHeight);
    return;
  }
  img.addEventListener(
    'load',
    () => overlay.syncFromImage(img.naturalWidth, img.naturalHeight),
    { once: true },
  );
}

function switchMode(): void {
  if (mode === 'demo') {
    mode = 'camera';
    localStorage.setItem('hearhere.mode', mode);
    void startCamera(requestedDeviceId);
  } else {
    startDemo();
  }
}

/* Scan -------------------------------------------------------------------- */

async function scan(): Promise<void> {
  const snap = store.get();
  const armed: AppState[] = ['live', 'ready', 'hovering', 'committing', 'speaking', 'defining'];
  if (!armed.includes(snap.state)) return;
  unlockSpeech(); // the first Scan gesture also unlocks speechSynthesis
  if (!snap.demo && handVisible(config.tracking.presenceHoldMs)) {
    store.set({ error: 'A hand is in view — move it out of the camera, then press Scan.' });
    return;
  }
  store.set({ state: 'scanning', error: null });
  try {
    await initOcr((progress) => store.set({ ocrProgress: progress }));
    store.set({ ocrProgress: null });
    const outcome = await scanFrame(mode === 'demo' ? ui.demoPage : ui.video);
    pointing = createPointingState(); // fresh words, fresh pointing
    cancelDefine();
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
    trackingLoop = startTrackingLoop(ui.video, onHandSample, (fps) => {
      trackingFps = fps;
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    store.set({
      error: `Hand tracking failed to load — pointing is disabled. ${message}`,
    });
  }
}

function stopTrackingLoop(): void {
  trackingLoop?.stop();
  trackingLoop = null;
  trackingStarted = false; // the camera restarts the loop on its return
}

function onHandSample(sample: FingertipSample): void {
  if (mouseMode || mode === 'demo') return; // the mouse drives pointing instead
  feedPointing(sample);
}

/* Wiring ------------------------------------------------------------------ */

ui.onScan(() => void scan());
ui.onCameraChange((deviceId) => void startCamera(deviceId || undefined));
ui.onDebugToggle((on) => store.set({ debug: on }));
ui.onRetry(() => void startCamera(requestedDeviceId));
ui.onModeSwitch(switchMode);

ui.setLanguage(language);
ui.onLanguageChange((id) => {
  language = id;
  localStorage.setItem('hearhere.lang', id);
  // Resting on a word? Look it up again in the new language right away.
  if (lastFrame && lastFrame.activeIndex !== null) void onDefine(lastFrame.activeIndex);
});

// Mouse-as-fingertip (debug in camera mode, the only way in demo mode).
ui.onMouseModeToggle((on) => {
  mouseMode = on;
  if (!on) feedPointing({ t: performance.now(), present: false, x: 0, y: 0 });
});
ui.onFrameMouseMove((clientX, clientY) => {
  if (!mouseMode && mode !== 'demo') return;
  const p = overlay.mapClientToCamera(clientX, clientY);
  if (p) feedPointing({ t: performance.now(), present: true, x: p.x, y: p.y });
});
ui.onFrameMouseLeave(() => {
  if (mouseMode || mode === 'demo') feedPointing({ t: performance.now(), present: false, x: 0, y: 0 });
});

// Spacebar scans, unless the user is operating a form control.
window.addEventListener('keydown', (e) => {
  if (e.code !== 'Space' || e.repeat) return;
  const target = e.target instanceof HTMLElement ? e.target : null;
  if (target && (target.tagName === 'SELECT' || (target.tagName === 'INPUT' && target instanceof HTMLInputElement && target.type === 'checkbox'))) return;
  const snap = store.get();
  const armed: AppState[] = ['live', 'ready', 'hovering', 'committing', 'speaking', 'defining'];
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

/* Boot ---------------------------------------------------------------------- */

initSpeech();

void initOcr((progress) => store.set({ ocrProgress: progress })).catch((err) => {
  console.error('OCR engine failed to load', err);
  store.set({
    ocrProgress: null,
    error: 'The OCR engine failed to load. It downloads once and then caches — check your connection and reload.',
  });
});

// Demo first: no camera permission is requested until the user switches.
if (mode === 'camera') {
  void startCamera();
} else {
  startDemo();
}
