import { config } from '../core/config';
import { describeCameraError, listCameras, openCamera } from '../core/camera';
import { requestExplain } from '../core/explain';
import { initOcr, scanFrame } from '../core/ocr';
import {
  advancePointing,
  createPointingState,
  type PointingParams,
  type PointingState,
} from '../core/pointing';
import {
  hasVoiceFor,
  initSpeech,
  speakExplanation,
  speakLine,
  speakWord,
  stopSpeaking,
  unlockSpeech,
} from '../core/speech';
import {
  advanceLineSweep,
  createLineSweepState,
  lineWordIndices,
  type LineSweepParams,
  type LineSweepState,
} from '../core/lineSweep';
import { syllableBreakdown } from '../core/syllables';
import { createStore, type SourceMode } from '../core/state';
import type { AppState, FingertipSample, PointingFrame, WordRecord } from '../core/types';
import {
  captureFingerReference,
  checkViewStable,
  disposeFingerTracking,
  initFingerTracking,
  resetFingerReference,
  setFingerReference,
  startFingerTrackingLoop,
  type FingerTrackingLoop,
} from '../core/fingerTracking';
import { languages } from '../../shared/languages.mjs';
import type { CardModel, CardPlace } from './cardPlace';
import { scanArmed } from './status';
import { VideoOverlay } from './overlay';

/**
 * The bridge between core and React. This class owns every platform
 * resource and all app logic — camera stream, OCR worker, finger tracking,
 * the pointing machine, speech, definitions, demo mode — and imports
 * no React. Components render the store and call actions; per-frame
 * work writes to the overlay canvas directly, never through React
 * state. attach() receives the DOM handles components hold as refs.
 */

/** The DOM handles React lends the controller for the app's lifetime. */
export interface ControllerHosts {
  video: HTMLVideoElement;
  demoPage: HTMLImageElement;
  overlayCanvas: HTMLCanvasElement;
  frame: HTMLElement;
}

/** What the definition card renders, published from define events. */
export interface CardView {
  model: CardModel;
  place: CardPlace;
}

/** Scan lifecycle for the loader, published however the scan was started. */
export type ScanEvent = 'start' | 'done' | 'error';

/** The single app state store — core's, created once here. */
export const store = createStore();

const storedMode = (): SourceMode => {
  const value = localStorage.getItem('hearhere.mode');
  return value === 'camera' || value === 'off' ? value : 'demo';
};

const storedLanguage = (): string => {
  const value = localStorage.getItem('hearhere.lang');
  return languages.some((l) => l.id === value) ? (value as string) : languages[0].id;
};

/** The demo's single English sample page; the picker changes only the explanation. */
const DEMO_PAGE_SRC = '/demo/english.png';

/** Shown once if the reference comparison says the page has moved. */
const PAGE_MOVED_ERROR = 'The page moved or the light changed — scan again.';
/** Shown before Scan if the view is not still enough for a reference frame. */
const VIEW_NOT_STILL_ERROR =
  'A hand is in view or the page is moving — keep your hand out of the frame, then press Scan.';

export class Controller {
  private hosts: ControllerHosts | null = null;
  private overlay: VideoOverlay | null = null;
  private unsubscribeStore: (() => void) | null = null;
  private readonly removeListeners: (() => void)[] = [];

  /* Three input states: the demo page (default, no permission asked), the
     live camera, or the camera-off placeholder. Persisted across reloads. */
  private mode: SourceMode = storedMode();
  private language: string = storedLanguage();
  private currentStream: MediaStream | null = null;
  private requestedDeviceId: string | undefined;
  private trackingLoop: FingerTrackingLoop | null = null;
  private trackingStarted = false;
  /** One Scan at a time, including the pre-scan stillness check. */
  private scanBusy = false;
  /** The page-moved error is already showing; do not republish it every frame. */
  private fingerUnstable = false;
  /** Bumped by every camera start/stop so late opens can discard themselves. */
  private cameraToken = 0;
  /** Bumped by mode/language switches so late scans cannot land on a new source. */
  private scanToken = 0;
  /** Prototype mode briefly shows every scanned word box after a Scan. */
  private scanFlash = false;
  private scanFlashTimer: number | null = null;

  private pointing: PointingState = createPointingState();
  private lastFrame: PointingFrame | null = null;
  private speechActive = false;
  /** Gesture detector for sweeping left-to-right underneath a line. */
  private lineSweep: LineSweepState = createLineSweepState();
  /** True while a swept line is being read aloud (suppresses normal pointing). */
  private lineReading = false;
  /** Bumped on every line-read start/stop so stale callbacks are ignored. */
  private lineReadSeq = 0;
  /** Mouse fallback in camera mode (always on in demo mode). */
  private mouseMode = localStorage.getItem('hearhere.mouse') === 'on';
  /** True while the finger tracker currently sees a fingertip in camera mode. */
  private fingerPresent = false;
  /** True while finger samples are the input driving pointing. */
  private fingerDriving = false;
  /** Sticky notice while finger tracking is down, preserved across scans. */
  private trackingError: string | null = null;

  /** The current definition request; anything else makes it stale. */
  private defineToken = 0;
  private defineAbort: AbortController | null = null;
  private explaining = false;

  // Card pub/sub — ExplainCard subscribes with useSyncExternalStore.
  private card: CardView | null = null;
  private readonly cardListeners = new Set<() => void>();

  // Scan pub/sub — the loader follows every scan, whether Scan or Space started it.
  private readonly scanListeners = new Set<(event: ScanEvent) => void>();

  /* Lifecycle ---------------------------------------------------------------- */

  /**
   * Bind the DOM handles, wire native listeners and boot. Returns the
   * matching detach. Idempotent: a second attach without a detach is
   * a no-op, so a future StrictMode double-mount stays survivable.
   */
  attach(hosts: ControllerHosts): () => void {
    // Already attached: the second attach is a no-op and its cleanup must not
    // tear down the live controller owned by the first attach.
    if (this.hosts) return () => {};
    this.hosts = hosts;
    this.overlay = new VideoOverlay(hosts.frame, hosts.video, hosts.overlayCanvas);

    // Word boxes redraw from the store — React is not involved. Demo mode
    // shows every box; prototype/camera mode shows them all briefly after a
    // scan, then only the active word.
    this.unsubscribeStore = store.subscribe(() => this.renderBoxes());

    const onMouseMove = (e: MouseEvent): void => this.handleFrameMouse(e.clientX, e.clientY);
    const onMouseLeave = (): void => this.handleFrameLeave();
    hosts.frame.addEventListener('mousemove', onMouseMove);
    hosts.frame.addEventListener('mouseleave', onMouseLeave);
    this.removeListeners.push(() => {
      hosts.frame.removeEventListener('mousemove', onMouseMove);
      hosts.frame.removeEventListener('mouseleave', onMouseLeave);
    });

    const onKey = (e: KeyboardEvent): void => this.onKeyDown(e);
    window.addEventListener('keydown', onKey);
    this.removeListeners.push(() => window.removeEventListener('keydown', onKey));

    const onVideoGeometry = (): void => this.overlay?.syncFromVideo();
    hosts.video.addEventListener('loadedmetadata', onVideoGeometry);
    hosts.video.addEventListener('resize', onVideoGeometry);
    this.removeListeners.push(() => {
      hosts.video.removeEventListener('loadedmetadata', onVideoGeometry);
      hosts.video.removeEventListener('resize', onVideoGeometry);
    });

    const onDeviceChange = (): void => void this.refreshDevices();
    navigator.mediaDevices?.addEventListener('devicechange', onDeviceChange);
    this.removeListeners.push(() =>
      navigator.mediaDevices?.removeEventListener('devicechange', onDeviceChange),
    );

    this.boot();
    return () => this.detach();
  }

  /** Full teardown: camera, tracking, listeners, subscriptions. */
  detach(): void {
    this.cameraToken += 1;
    this.scanToken += 1;
    this.clearScanFlash();
    this.cancelDefine();
    this.cancelLineRead();
    this.lineSweep = createLineSweepState();
    stopSpeaking();
    this.pointing = createPointingState();
    this.lastFrame = null;
    this.trackingError = null;
    this.stopTrackingLoop();
    disposeFingerTracking();
    this.resetFingerInput();
    this.currentStream?.getTracks().forEach((t) => t.stop());
    this.currentStream = null;
    if (this.hosts) this.hosts.video.srcObject = null;
    this.unsubscribeStore?.();
    this.unsubscribeStore = null;
    for (const off of this.removeListeners.splice(0)) off();
    this.overlay?.dispose();
    this.overlay = null;
    this.hosts = null;
  }

  /** Draw the current word boxes with the active mode/flash rules. */
  private renderBoxes(): void {
    const snap = store.get();
    this.overlay?.render(snap.words, snap.mode !== 'camera' || this.scanFlash);
  }

  /** Cancel the post-scan prototype box flash (mode changes, new scan, teardown). */
  private clearScanFlash(): void {
    if (this.scanFlashTimer !== null) {
      window.clearTimeout(this.scanFlashTimer);
      this.scanFlashTimer = null;
    }
    this.scanFlash = false;
  }

  /** Prototype mode only: show every scanned box for a few seconds, then drop
   *  back to the fingertip-only rule. Demo mode always keeps all boxes. */
  private startScanFlash(): void {
    this.clearScanFlash();
    this.scanFlash = true;
    this.scanFlashTimer = window.setTimeout(() => {
      this.scanFlashTimer = null;
      this.scanFlash = false;
      this.renderBoxes();
    }, config.overlay.scanFlashMs);
  }

  private boot(): void {
    store.set({ mode: this.mode, language: this.language, mouse: this.mouseMode });
    initSpeech();
    // OCR loads lazily on the first Scan (with its progress shown in the
    // loader), so opening the page never downloads the engine needlessly.
    void this.refreshDevices();
    // Demo first: no camera permission is requested until the user switches.
    if (this.mode === 'camera') void this.startCamera();
    else if (this.mode === 'demo') this.startDemo();
    else store.set({ mode: 'off', demo: false, state: 'idle' });
  }

  /* Actions (called by components) ------------------------------------------- */

  /** Run a scan; resolves once the outcome is in the store. */
  scan(): Promise<void> {
    return this.runScan();
  }

  retry(): void {
    void this.startCamera(this.requestedDeviceId);
  }

  selectCamera(deviceId: string | undefined): void {
    void this.startCamera(deviceId);
  }

  /** Frame's Demo pill: on shows the demo page, off shows the placeholder. */
  setDemo(on: boolean): void {
    if (on) {
      if (this.mode !== 'demo') this.startDemo();
    } else if (this.mode === 'demo') {
      this.showOff();
    }
  }

  /** Panel's Camera row: on opens the webcam (leaving the demo page). */
  setCamera(on: boolean): void {
    if (on) void this.startCamera(this.requestedDeviceId);
    else if (this.mode === 'camera') this.showOff();
  }

  setLanguage(id: string): void {
    if (!languages.some((l) => l.id === id)) return;
    this.language = id;
    localStorage.setItem('hearhere.lang', id);
    store.set({ language: id });
    // Resting on a word whose explanation is already showing? Look it up
    // again in the new language right away. Merely hovering over a word (no
    // card yet) must wait for the normal dwell + stillness. The demo page and
    // its scanned words stay exactly as they are.
    if (this.card !== null && this.lastFrame && this.lastFrame.activeIndex !== null) {
      void this.onDefine(this.lastFrame.activeIndex);
    }
  }

  /** Panel's Mouse row: mouse as fingertip fallback in camera mode. */
  setMouse(on: boolean): void {
    const wasOn = this.mouseMode;
    this.mouseMode = on;
    localStorage.setItem('hearhere.mouse', on ? 'on' : 'off');
    store.set({ mouse: on });
    // Turning the fallback off clears a word the cursor was holding, but must
    // not interrupt a finger that is driving pointing.
    if (!on && wasOn && this.mode === 'camera' && !this.fingerPresent) {
      this.feedPointing({ t: performance.now(), present: false, x: 0, y: 0 });
    }
  }

  /** Drop the finger/mouse input-ownership flags. */
  private resetFingerInput(): void {
    this.fingerPresent = false;
    this.fingerDriving = false;
  }

  /* Card store ---------------------------------------------------------------- */

  subscribeCard = (listener: () => void): (() => void) => {
    this.cardListeners.add(listener);
    return () => this.cardListeners.delete(listener);
  };

  getCard = (): CardView | null => this.card;

  private publishCard(view: CardView | null): void {
    this.card = view;
    for (const listener of this.cardListeners) listener();
  }

  /* Scan store ---------------------------------------------------------------- */

  subscribeScan = (listener: (event: ScanEvent) => void): (() => void) => {
    this.scanListeners.add(listener);
    return () => this.scanListeners.delete(listener);
  };

  private publishScan(event: ScanEvent): void {
    for (const listener of this.scanListeners) listener(event);
  }

  /* Pointing ------------------------------------------------------------------- */

  private readonly pointingParams: PointingParams = {
    dwellMs: config.pointing.dwellMs,
    glideDwellMs: config.pointing.glideDwellMs,
    glideLeaveMs: config.pointing.glideLeaveMs,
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

  private readonly lineSweepParams: LineSweepParams = {
    minLineFraction: config.lineRead.minLineFraction,
    minTravelHeights: config.lineRead.minTravelHeights,
    maxDurationMs: config.lineRead.maxDurationMs,
    maxGapMs: config.lineRead.maxGapMs,
    aboveToleranceHeights: config.lineRead.aboveToleranceHeights,
    bandBelowHeights: config.lineRead.bandBelowHeights,
    sideMarginHeights: config.lineRead.sideMarginHeights,
    maxDriftHeights: config.lineRead.maxDriftHeights,
    startJitterHeights: config.lineRead.startJitterHeights,
    reversalHeights: config.lineRead.reversalHeights,
    rearmMs: config.lineRead.rearmMs,
  };

  /** The mouse may act as the fingertip in demo mode, or in camera mode only
   *  when the Mouse toggle is on and the finger is not currently visible. */
  private mouseActive(): boolean {
    return this.mode === 'demo' || (this.mode === 'camera' && this.mouseMode);
  }

  private frameWidth(): number {
    if (this.mode === 'demo') return this.hosts?.demoPage.naturalWidth ?? 0;
    return this.hosts?.video.videoWidth ?? 0;
  }

  /** Feed one raw fingertip sample (hand or mouse) through pointing. */
  private feedPointing(sample: FingertipSample): void {
    const snap = store.get();
    const running: AppState[] = ['ready', 'hovering', 'committing', 'speaking', 'defining'];
    if (!running.includes(snap.state)) return; // no stable word set to point at
    const sweep = advanceLineSweep(this.lineSweep, sample, snap.words, this.lineSweepParams);
    this.lineSweep = sweep.state;
    if (sweep.triggeredLineId !== null) this.startLineRead(sweep.triggeredLineId);

    const prevActive = this.pointing.activeIndex;
    const outcome = advancePointing(
      this.pointing,
      sample,
      snap.words,
      this.frameWidth(),
      this.pointingParams,
    );
    this.pointing = outcome.state;
    this.lastFrame = outcome.frame;
    this.overlay?.renderPointing(outcome.frame);
    if (!this.lineReading && outcome.state.activeIndex !== prevActive) {
      this.cancelDefine(); // the word changed
    }
    if (!this.lineReading) {
      for (const ev of outcome.events) {
        if (ev.type === 'commit') this.onCommit(ev.index);
        else if (ev.type === 'define') void this.onDefine(ev.index);
      }
    }
    this.syncPointingLabel();
  }

  private onCommit(index: number): void {
    const word = store.get().words[index];
    if (!word) return;
    speakWord(word.text, {
      onStart: () => {
        this.speechActive = true;
        store.set({ state: 'speaking' });
      },
      onEnd: () => {
        this.speechActive = false;
        this.syncPointingLabel();
      },
    });
  }

  /* Line reading (a left-to-right sweep underneath a line) ------------------- */

  /** Start reading one whole line from its first word to its last. */
  private startLineRead(lineId: number): void {
    const words = store.get().words;
    const indices = lineWordIndices(words, lineId);
    if (indices.length === 0) return;
    const seq = ++this.lineReadSeq;
    this.lineReading = true;
    this.speechActive = false;
    this.pointing = createPointingState();
    this.lastFrame = null;
    this.cancelDefine();
    this.overlay?.renderLineRead(lineId, null);
    const queued = speakLine(
      indices.map((index) => ({ index, text: words[index].text })),
      {
        onWordStart: (index) => {
          if (seq !== this.lineReadSeq || !this.lineReading) return;
          this.speechActive = true;
          this.overlay?.renderLineRead(lineId, index);
          this.syncPointingLabel();
        },
        onEnd: () => {
          if (seq !== this.lineReadSeq) return;
          this.finishLineRead();
        },
      },
    );
    if (!queued) {
      this.finishLineRead();
      return;
    }
    this.syncPointingLabel();
  }

  /** The swept line finished reading naturally; resume normal pointing. */
  private finishLineRead(): void {
    this.lineReading = false;
    this.speechActive = false;
    this.pointing = createPointingState();
    this.lastFrame = null;
    this.overlay?.clearPointing();
    this.syncPointingLabel();
  }

  /** Stop a line read and its speech — new scan, mode switch or teardown. */
  private cancelLineRead(): void {
    this.lineReadSeq += 1;
    if (!this.lineReading) return;
    this.lineReading = false;
    this.speechActive = false;
    stopSpeaking();
    this.pointing = createPointingState();
    this.lastFrame = null;
    this.overlay?.clearPointing();
    this.syncPointingLabel();
  }

  /* Definition / translation ------------------------------------------------ */

  private languageOf(id: string) {
    return languages.find((l) => l.id === id) ?? null;
  }

  /** Where the card may sit, relative to the word's line, in CSS px. */
  private placeFor(word: WordRecord): CardPlace {
    const lt = this.overlay?.mapCameraToFrame(word.box.x, word.box.y) ?? { x: 0, y: 0 };
    const rb =
      this.overlay?.mapCameraToFrame(word.box.x + word.box.w, word.box.y + word.box.h) ??
      { x: 0, y: 0 };
    return {
      frameW: this.hosts?.frame.clientWidth ?? 0,
      frameH: this.hosts?.frame.clientHeight ?? 0,
      lineTop: lt.y,
      lineBottom: rb.y,
      lineLeft: lt.x,
    };
  }

  private async onDefine(index: number): Promise<void> {
    const snap = store.get();
    const word = snap.words[index];
    const lang = this.languageOf(this.language);
    if (!word || !lang) return;
    const breakdown = syllableBreakdown(word.text, config.syllables);
    const syllables = breakdown?.difficult ? breakdown.syllables : [];
    const token = ++this.defineToken;
    this.defineAbort?.abort();
    const abort = new AbortController();
    this.defineAbort = abort;
    this.explaining = true;
    this.syncPointingLabel();
    this.publishCard({
      model: {
        phase: 'loading',
        word: word.text,
        languageLabel: lang.label,
        text: '',
        syllables,
        code: '',
        spoken: false,
      },
      place: this.placeFor(word),
    });

    const outcome = await requestExplain(word.text, word.lineText, lang.id, {
      signal: abort.signal,
    });
    if (this.defineAbort === abort) this.defineAbort = null;
    if (token !== this.defineToken) return; // hand left, word changed, scan reset or aborted

    this.explaining = false;
    if (outcome.status !== 'ok') {
      this.publishCard({
        model: {
          phase: outcome.status,
          word: word.text,
          languageLabel: lang.label,
          text: '',
          syllables,
          code: outcome.message,
          spoken: false,
        },
        place: this.placeFor(word),
      });
      this.syncPointingLabel();
      return;
    }

    const spoken = hasVoiceFor(lang.speechLang);
    this.publishCard({
      model: {
        phase: 'ok',
        word: word.text,
        languageLabel: lang.label,
        text: outcome.text,
        syllables,
        code: '',
        spoken,
      },
      place: this.placeFor(word),
    });
    if (spoken) {
      speakExplanation(outcome.text, lang.speechLang, {
        onStart: () => {
          this.speechActive = true;
          this.syncPointingLabel();
        },
        onEnd: () => {
          this.speechActive = false;
          this.syncPointingLabel();
        },
      });
    }
    this.syncPointingLabel();
  }

  /** Cancel the pending definition: hand left, word changed, new scan or mode. */
  private cancelDefine(): void {
    this.defineToken += 1; // any in-flight response becomes stale
    this.defineAbort?.abort(); // stop the network request too
    this.defineAbort = null;
    this.publishCard(null);
    if (this.explaining) {
      this.explaining = false;
      this.syncPointingLabel();
    }
  }

  /** Keep the store's state label in step with pointing and speech. */
  private syncPointingLabel(): void {
    const snap = store.get();
    const family: AppState[] = ['ready', 'hovering', 'committing', 'speaking', 'defining'];
    if (!family.includes(snap.state)) return; // camera boot, scanning and errors own the state
    let label: AppState = 'ready';
    if (this.speechActive) {
      label = 'speaking';
    } else if (this.explaining) {
      label = 'defining';
    } else if (this.lastFrame && this.lastFrame.activeIndex !== null) {
      label = this.lastFrame.dwellProgress > 0 ? 'committing' : 'hovering';
    }
    if (label !== snap.state) store.set({ state: label });
  }

  /* Camera and demo page ----------------------------------------------------- */

  private stopStream(): void {
    this.currentStream?.getTracks().forEach((t) => t.stop());
    this.currentStream = null;
    if (this.hosts) this.hosts.video.srcObject = null;
  }

  /** Camera-off placeholder: no source, nothing scanned, Scan disabled. */
  private showOff(): void {
    this.cameraToken += 1;
    this.scanToken += 1;
    this.clearScanFlash();
    this.mode = 'off';
    localStorage.setItem('hearhere.mode', 'off');
    this.pointing = createPointingState();
    this.overlay?.clearPointing();
    this.lastFrame = null;
    this.cancelDefine();
    this.cancelLineRead();
    this.lineSweep = createLineSweepState();
    this.stopTrackingLoop();
    this.trackingError = null;
    resetFingerReference();
    this.resetFingerInput();
    this.fingerUnstable = false;
    this.stopStream();
    store.set({
      mode: 'off',
      demo: false,
      state: 'idle',
      camera: null,
      cameraId: null,
      words: [],
      scan: null,
      error: null,
      ocrProgress: null,
    });
  }

  private async startCamera(deviceId?: string): Promise<void> {
    const token = ++this.cameraToken;
    this.scanToken += 1;
    this.clearScanFlash();
    this.requestedDeviceId = deviceId;
    this.mode = 'camera';
    localStorage.setItem('hearhere.mode', 'camera');
    this.pointing = createPointingState();
    this.overlay?.clearPointing();
    this.lastFrame = null;
    this.cancelDefine();
    this.cancelLineRead();
    this.lineSweep = createLineSweepState();
    this.trackingError = null;
    resetFingerReference();
    this.resetFingerInput();
    this.fingerUnstable = false;
    store.set({
      mode: 'camera',
      demo: false,
      state: 'idle',
      error: null,
      camera: null,
      cameraId: deviceId ?? null,
      words: [],
      scan: null,
      ocrProgress: null,
    });
    try {
      const cam = await openCamera(deviceId);
      if (token !== this.cameraToken) {
        cam.stream.getTracks().forEach((t) => t.stop());
        return;
      }
      // Keep the old stream running until the new one is ready, then swap.
      this.currentStream?.getTracks().forEach((t) => t.stop());
      this.currentStream = cam.stream;
      if (this.hosts) {
        this.hosts.video.srcObject = cam.stream;
        this.overlay?.useVideo();
        void this.hosts.video.play().catch(() => undefined);
      }
      store.set({
        state: 'live',
        camera: {
          deviceId: cam.deviceId,
          label: cam.label,
          width: cam.width,
          height: cam.height,
        },
        cameraId: cam.deviceId,
      });
      void this.refreshDevices();
      void this.ensureTracking(token);
    } catch (err) {
      if (token !== this.cameraToken) return;
      // A previously live stream must not keep running behind the error.
      this.stopStream();
      store.set({ state: 'error', camera: null, error: describeCameraError(err) });
    }
  }

  private async refreshDevices(): Promise<void> {
    try {
      store.set({ devices: await listCameras() });
    } catch {
      // Picker stays as-is; labels may be unavailable.
    }
  }

  /** Demo mode: the bundled English sample page, mouse as fingertip. */
  private startDemo(): void {
    this.cameraToken += 1;
    this.scanToken += 1;
    this.clearScanFlash();
    this.mode = 'demo';
    localStorage.setItem('hearhere.mode', 'demo');
    this.pointing = createPointingState();
    this.overlay?.clearPointing();
    this.lastFrame = null;
    this.cancelDefine();
    this.cancelLineRead();
    this.lineSweep = createLineSweepState();
    this.stopTrackingLoop();
    this.trackingError = null;
    resetFingerReference();
    this.resetFingerInput();
    this.fingerUnstable = false;
    this.stopStream();
    if (this.hosts) this.hosts.demoPage.src = DEMO_PAGE_SRC;
    this.fitDemoImage();
    store.set({
      mode: 'demo',
      demo: true,
      state: 'live',
      error: null,
      camera: null,
      cameraId: null,
      words: [],
      scan: null,
      ocrProgress: null,
    });
  }

  /** Fit the overlay canvas to the demo image once it has real dimensions. */
  private fitDemoImage(): void {
    const img = this.hosts?.demoPage;
    if (!img) return;
    if (img.complete && img.naturalWidth) {
      this.overlay?.syncFromImage(img.naturalWidth, img.naturalHeight);
      return;
    }
    img.addEventListener(
      'load',
      () => {
        if (this.mode === 'demo') this.overlay?.syncFromImage(img.naturalWidth, img.naturalHeight);
      },
      { once: true },
    );
  }

  /* Scan -------------------------------------------------------------------- */

  private async runScan(): Promise<void> {
    const snap = store.get();
    const armed: AppState[] = ['live', 'ready', 'hovering', 'committing', 'speaking', 'defining'];
    if (!armed.includes(snap.state) || this.mode === 'off' || this.scanBusy) return;

    this.scanBusy = true;
    try {
      this.cancelLineRead(); // a new Scan stops any line being read aloud
      this.lineSweep = createLineSweepState();
      unlockSpeech(); // the first Scan gesture also unlocks speechSynthesis

      const sourceMode = this.mode;
      // Always true for camera scans, even with the Mouse fallback on: the
      // scanned frame is the finger tracker's reference either way.
      const cameraInput = sourceMode === 'camera';
      const video = this.hosts?.video;
      // Claim this scan's token before any await: a mode/input switch during
      // the stillness check bumps scanToken and invalidates this scan.
      const token = ++this.scanToken;

      // The scanned frame becomes the tracker's background. A hand or a
      // moving page in that frame would become invisible, so check first.
      if (cameraInput) {
        if (!video) {
          store.set({ error: 'The camera is not ready yet.' });
          this.publishScan('error');
          return;
        }
        const still = await checkViewStable(video);
        if (token !== this.scanToken || this.mode !== sourceMode) return;
        if (!still.stable) {
          store.set({ error: VIEW_NOT_STILL_ERROR });
          this.publishScan('error');
          return;
        }
      }

      this.clearScanFlash();
      // Keep a finger-tracking failure notice visible across scans.
      store.set({
        state: 'scanning',
        error: sourceMode === 'camera' ? this.trackingError : null,
      });
      this.publishScan('start');
      resetFingerReference();
      this.resetFingerInput();
      this.fingerUnstable = false;

      let reference: ImageBitmap | null = null;
      try {
        await initOcr((progress) => {
          if (token === this.scanToken) store.set({ ocrProgress: progress });
        });
        if (token !== this.scanToken) return;
        store.set({ ocrProgress: null });
        const source = sourceMode === 'demo' ? this.hosts?.demoPage : video;
        if (!source) throw new Error('the page is not ready yet');

        // OCR loading can take a few seconds on the first scan. Check again
        // right before the frame is taken.
        if (cameraInput && video) {
          const still = await checkViewStable(video);
          if (token !== this.scanToken || this.mode !== sourceMode) return;
          if (!still.stable) {
            throw new Error(
              'the view changed while scanning — keep your hand out of the frame and the page still',
            );
          }
        }

        if (sourceMode === 'camera') reference = await captureFingerReference(source);
        const outcome = await scanFrame(source);
        if (token !== this.scanToken) {
          reference?.close();
          return;
        }

        this.pointing = createPointingState();
        this.overlay?.clearPointing(); // fresh words, fresh pointing
        this.lastFrame = null; // no pointing frame survives a new word set
        this.lineSweep = createLineSweepState();
        this.cancelDefine();
        this.resetFingerInput();
        if (sourceMode === 'camera') this.startScanFlash();
        else this.clearScanFlash();
        store.set({ state: 'ready', words: outcome.words, scan: outcome.stats });
        if (reference) {
          setFingerReference(reference);
          reference = null;
        }
        this.publishScan('done');
      } catch (err) {
        reference?.close();
        if (token !== this.scanToken) return;
        const message = err instanceof Error ? err.message : String(err);
        this.lastFrame = null;
        store.set({
          state: 'live',
          words: [],
          scan: null,
          ocrProgress: null,
          error: `Scan failed — ${message}. Hold the page flat under the camera and try again.`,
        });
        this.publishScan('error');
      }
    } finally {
      this.scanBusy = false;
    }
  }

  /* Tracking ---------------------------------------------------------------- */

  private async ensureTracking(token: number): Promise<void> {
    if (this.trackingStarted) return;
    this.trackingStarted = true;
    try {
      await initFingerTracking();
      // Camera may have stopped or switched to demo while the worker was
      // loading. If the camera is (still or again) the active source, start
      // the loop on the one persistent video element even when this call was
      // superseded by a newer camera start — the newer call returned early.
      if (this.mode !== 'camera') {
        this.trackingStarted = false;
        return;
      }
      if (this.trackingLoop) return;
      const video = this.hosts?.video;
      if (!video) {
        this.trackingStarted = false;
        return;
      }
      this.trackingError = null;
      this.trackingLoop = startFingerTrackingLoop(video, (sample) => this.onHandSample(sample));
    } catch (err) {
      this.trackingStarted = false; // a later camera start may retry
      if (token !== this.cameraToken || this.mode !== 'camera') return;
      const message = err instanceof Error ? err.message : String(err);
      this.trackingError = `Finger tracking failed to start — pointing is disabled. ${message}`;
      store.set({ error: this.trackingError });
    }
  }

  private stopTrackingLoop(): void {
    this.trackingLoop?.stop();
    this.trackingLoop = null;
    this.trackingStarted = false; // the camera restarts the loop on its return
  }

  private onHandSample(sample: FingertipSample): void {
    if (this.mode !== 'camera') return;
    if (sample.unstable) {
      // Unreliable frame: release the finger so the Mouse fallback can work.
      this.fingerPresent = false;
      if (this.fingerDriving) {
        this.fingerDriving = false;
        this.feedPointing({ t: sample.t, present: false, x: 0, y: 0 });
      }
      if (!this.fingerUnstable) {
        this.fingerUnstable = true;
        store.set({ error: PAGE_MOVED_ERROR });
      }
      return;
    }
    if (this.fingerUnstable) {
      this.fingerUnstable = false;
      if (store.get().error === PAGE_MOVED_ERROR) store.set({ error: null });
    }
    if (sample.present) {
      // The finger always wins in camera mode, whatever the Mouse toggle says.
      this.fingerPresent = true;
      this.fingerDriving = true;
      this.feedPointing(sample);
      return;
    }
    this.fingerPresent = false;
    if (this.fingerDriving) {
      // Clear the hover the finger was holding, once. Later absent samples
      // are ignored so they cannot wipe out a word the fallback mouse holds.
      this.fingerDriving = false;
      this.feedPointing(sample);
    }
  }

  /* Input (native listeners, never React events) ------------------------------ */

  private handleFrameMouse(clientX: number, clientY: number): void {
    if (!this.mouseActive()) return;
    if (this.mode === 'camera' && this.fingerPresent) return; // finger wins
    this.fingerDriving = false;
    const p = this.overlay?.mapClientToCamera(clientX, clientY);
    if (p) this.feedPointing({ t: performance.now(), present: true, x: p.x, y: p.y });
    else this.feedPointing({ t: performance.now(), present: false, x: 0, y: 0 });
  }

  private handleFrameLeave(): void {
    if (!this.mouseActive()) return;
    if (this.mode === 'camera' && this.fingerPresent) return; // finger wins
    this.feedPointing({ t: performance.now(), present: false, x: 0, y: 0 });
  }

  /**
   * Space scans (unless a control is focused); M toggles mouse-as-fingertip.
   * Both shortcuts leave editable fields and an open language menu alone.
   */
  private onKeyDown(e: KeyboardEvent): void {
    if (e.repeat || e.ctrlKey || e.metaKey || e.altKey) return;
    const target = e.target instanceof HTMLElement ? e.target : null;
    if (e.code === 'Space') {
      if (
        target &&
        (target.tagName === 'SELECT' ||
          target.tagName === 'INPUT' ||
          target.tagName === 'BUTTON' ||
          target.tagName === 'TEXTAREA' ||
          target.isContentEditable)
      ) {
        return;
      }
      if (!scanArmed(store.get().state)) return;
      e.preventDefault();
      void this.runScan();
      return;
    }
    if (e.code === 'KeyM') {
      if (
        target &&
        (target.tagName === 'SELECT' ||
          target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.isContentEditable)
      ) {
        return;
      }
      if (document.querySelector('.glide-select__menu[data-state="open"]')) return;
      if (store.get().demo) return; // demo mode always uses the mouse as fingertip
      this.setMouse(!store.get().mouse);
    }
  }
}

/** One controller for the app's lifetime. */
export const controller = new Controller();
