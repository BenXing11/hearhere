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
import { hasVoiceFor, initSpeech, speakExplanation, speakWord, unlockSpeech } from '../core/speech';
import { createStore } from '../core/state';
import type { AppState, FingertipSample, PointingFrame, WordRecord } from '../core/types';
import {
  handVisible,
  initTracking,
  startTrackingLoop,
  trackingDelegate,
  type TrackingLoop,
} from '../core/tracking';
import { languages } from '../../shared/languages.mjs';
import type { CardModel, CardPlace } from './cardPlace';
import { scanArmed } from './status';
import { VideoOverlay } from './overlay';

/**
 * The bridge between core and React. This class owns every platform
 * resource and all app logic — camera stream, OCR worker, hand tracking,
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
  stage: HTMLElement;
  frame: HTMLElement;
}

/** What the definition card renders, published from define events. */
export interface CardView {
  model: CardModel;
  place: CardPlace;
}

/** The single app state store — core's, created once here. */
export const store = createStore();

/** Demo mode is the default (the deployed site never asks for a
 *  camera); anyone who switches to their camera stays switched. */
type Mode = 'demo' | 'camera';

export class Controller {
  private hosts: ControllerHosts | null = null;
  private overlay: VideoOverlay | null = null;
  private unsubscribeStore: (() => void) | null = null;
  private readonly removeListeners: (() => void)[] = [];

  private mode: Mode = localStorage.getItem('hearhere.mode') === 'camera' ? 'camera' : 'demo';
  private language: string = localStorage.getItem('hearhere.lang') ?? languages[0].id;
  private currentStream: MediaStream | null = null;
  private requestedDeviceId: string | undefined;
  private trackingLoop: TrackingLoop | null = null;
  private trackingStarted = false;

  private pointing: PointingState = createPointingState();
  private lastFrame: PointingFrame | null = null;
  private speechActive = false;
  private mouseMode = false; // debug checkbox, camera mode only
  private trackingFps = 0;

  /** The current definition request; anything else makes it stale. */
  private defineToken = 0;
  private explaining = false;

  // Card pub/sub — ExplainCard subscribes with useSyncExternalStore.
  private card: CardView | null = null;
  private readonly cardListeners = new Set<() => void>();

  /* Lifecycle ---------------------------------------------------------------- */

  /**
   * Bind the DOM handles, wire native listeners and boot. Returns the
   * matching detach. Idempotent: a second attach without a detach is
   * a no-op, so a future StrictMode double-mount stays survivable.
   */
  attach(hosts: ControllerHosts): () => void {
    if (this.hosts) return () => this.detach();
    this.hosts = hosts;
    this.overlay = new VideoOverlay(hosts.stage, hosts.frame, hosts.video, hosts.overlayCanvas);

    // Word boxes redraw from the store — React is not involved.
    this.unsubscribeStore = store.subscribe((snap) => {
      this.overlay?.render(snap.words, snap.debug);
    });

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
    this.cancelDefine();
    this.stopTrackingLoop();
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

  private boot(): void {
    initSpeech();
    void initOcr((progress) => store.set({ ocrProgress: progress })).catch((err) => {
      console.error('OCR engine failed to load', err);
      store.set({
        ocrProgress: null,
        error: 'The OCR engine failed to load. It downloads once and then caches — check your connection and reload.',
      });
    });
    // Demo first: no camera permission is requested until the user switches.
    if (this.mode === 'camera') void this.startCamera();
    else this.startDemo();
  }

  /* Actions (called by components) ------------------------------------------- */

  scan(): void {
    void this.runScan();
  }

  setDebug(on: boolean): void {
    store.set({ debug: on });
  }

  retry(): void {
    void this.startCamera(this.requestedDeviceId);
  }

  selectCamera(deviceId: string | undefined): void {
    void this.startCamera(deviceId);
  }

  switchMode(): void {
    if (this.mode === 'demo') {
      this.mode = 'camera';
      localStorage.setItem('hearhere.mode', this.mode);
      void this.startCamera(this.requestedDeviceId);
    } else {
      this.startDemo();
    }
  }

  getLanguage(): string {
    return this.language;
  }

  setLanguage(id: string): void {
    if (!languages.some((l) => l.id === id)) return;
    this.language = id;
    localStorage.setItem('hearhere.lang', id);
    // Resting on a word? Look it up again in the new language right away.
    if (this.lastFrame && this.lastFrame.activeIndex !== null) {
      void this.onDefine(this.lastFrame.activeIndex);
    }
  }

  /** The debug mouse toggle (camera mode; the demo mouse is always on). */
  setMouseMode(on: boolean): void {
    this.mouseMode = on;
    if (!on) this.feedPointing({ t: performance.now(), present: false, x: 0, y: 0 });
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

  /* Pointing ------------------------------------------------------------------- */

  private readonly pointingParams: PointingParams = {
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

  private frameWidth(): number {
    if (this.mode === 'demo') return this.hosts?.demoPage.naturalWidth ?? 0;
    return this.hosts?.video.videoWidth ?? 0;
  }

  /** Feed one raw fingertip sample (hand or demo/debug mouse) through pointing. */
  private feedPointing(sample: FingertipSample): void {
    const snap = store.get();
    const running: AppState[] = ['ready', 'hovering', 'committing', 'speaking', 'defining'];
    if (!running.includes(snap.state)) return; // no stable word set to point at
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
    this.overlay?.renderPointing(outcome.frame, this.debugLine(outcome.frame));
    if (outcome.state.activeIndex !== prevActive) this.cancelDefine(); // the word changed
    for (const ev of outcome.events) {
      if (ev.type === 'commit') this.onCommit(ev.index);
      else if (ev.type === 'define') void this.onDefine(ev.index);
    }
    this.syncPointingLabel();
  }

  private debugLine(frame: PointingFrame): string {
    const parts = [
      store.get().state,
      `${this.trackingFps} fps`,
      `${Math.round(frame.speed)} px/s`,
      `dwell ${frame.dwellProgress.toFixed(2)}`,
    ];
    const delegate = trackingDelegate();
    if (delegate) parts.push(delegate);
    if (this.mouseMode || this.mode === 'demo') parts.push('mouse');
    return parts.join(' · ');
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

  /* Definition / translation ------------------------------------------------ */

  private languageOf(id: string) {
    return languages.find((l) => l.id === id) ?? null;
  }

  /** Where the card may sit, relative to the word's line, in CSS px. */
  private placeFor(word: WordRecord): CardPlace {
    const frameRect = this.hosts?.frame.getBoundingClientRect();
    const lt = this.overlay?.mapCameraToFrame(word.box.x, word.box.y) ?? { x: 0, y: 0 };
    const rb =
      this.overlay?.mapCameraToFrame(word.box.x + word.box.w, word.box.y + word.box.h) ??
      { x: 0, y: 0 };
    return {
      frameW: frameRect?.width ?? 0,
      frameH: frameRect?.height ?? 0,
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
    const token = ++this.defineToken;
    this.explaining = true;
    this.syncPointingLabel();
    this.publishCard({
      model: {
        phase: 'loading',
        word: word.text,
        languageLabel: lang.label,
        text: '',
        code: '',
        spoken: false,
      },
      place: this.placeFor(word),
    });

    const outcome = await requestExplain(word.text, word.lineText, lang.id);
    if (token !== this.defineToken) return; // hand left, word changed or scan reset

    this.explaining = false;
    if (outcome.status !== 'ok') {
      this.publishCard({
        model: {
          phase: outcome.status,
          word: word.text,
          languageLabel: lang.label,
          text: '',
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

  private async startCamera(deviceId?: string): Promise<void> {
    this.requestedDeviceId = deviceId;
    this.pointing = createPointingState();
    this.cancelDefine();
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
      });
      void this.refreshDevices();
      void this.ensureTracking();
    } catch (err) {
      this.currentStream = null;
      if (this.hosts) this.hosts.video.srcObject = null;
      store.set({ state: 'error', error: describeCameraError(err) });
    }
  }

  private async refreshDevices(): Promise<void> {
    try {
      store.set({ devices: await listCameras() });
    } catch {
      // Picker stays as-is; labels may be unavailable.
    }
  }

  /** Demo mode: the bundled sample page, the mouse as the fingertip. */
  private startDemo(): void {
    this.mode = 'demo';
    localStorage.setItem('hearhere.mode', this.mode);
    this.pointing = createPointingState();
    this.cancelDefine();
    this.stopTrackingLoop();
    this.currentStream?.getTracks().forEach((t) => t.stop());
    this.currentStream = null;
    if (this.hosts) {
      this.hosts.video.srcObject = null;
      this.hosts.demoPage.src = '/demo/sample-page.png';
    }
    this.fitDemoImage();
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
  private fitDemoImage(): void {
    const img = this.hosts?.demoPage;
    if (!img) return;
    if (img.complete && img.naturalWidth) {
      this.overlay?.syncFromImage(img.naturalWidth, img.naturalHeight);
      return;
    }
    img.addEventListener(
      'load',
      () => this.overlay?.syncFromImage(img.naturalWidth, img.naturalHeight),
      { once: true },
    );
  }

  /* Scan -------------------------------------------------------------------- */

  private async runScan(): Promise<void> {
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
      const source =
        this.mode === 'demo' ? this.hosts?.demoPage : this.hosts?.video;
      if (!source) return;
      const outcome = await scanFrame(source);
      this.pointing = createPointingState(); // fresh words, fresh pointing
      this.cancelDefine();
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

  private async ensureTracking(): Promise<void> {
    if (this.trackingStarted) return;
    this.trackingStarted = true;
    try {
      await initTracking();
      const video = this.hosts?.video;
      if (!video) return;
      this.trackingLoop = startTrackingLoop(video, (sample) => this.onHandSample(sample), (fps) => {
        this.trackingFps = fps;
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      store.set({
        error: `Hand tracking failed to load — pointing is disabled. ${message}`,
      });
    }
  }

  private stopTrackingLoop(): void {
    this.trackingLoop?.stop();
    this.trackingLoop = null;
    this.trackingStarted = false; // the camera restarts the loop on its return
  }

  private onHandSample(sample: FingertipSample): void {
    if (this.mouseMode || this.mode === 'demo') return; // the mouse drives pointing instead
    this.feedPointing(sample);
  }

  /* Input (native listeners, never React events) ------------------------------ */

  private handleFrameMouse(clientX: number, clientY: number): void {
    if (!this.mouseMode && this.mode !== 'demo') return;
    const p = this.overlay?.mapClientToCamera(clientX, clientY);
    if (p) this.feedPointing({ t: performance.now(), present: true, x: p.x, y: p.y });
  }

  private handleFrameLeave(): void {
    if (this.mouseMode || this.mode === 'demo') {
      this.feedPointing({ t: performance.now(), present: false, x: 0, y: 0 });
    }
  }

  /** Spacebar scans, unless the user is operating a form control. */
  private onKeyDown(e: KeyboardEvent): void {
    if (e.code !== 'Space' || e.repeat) return;
    const target = e.target instanceof HTMLElement ? e.target : null;
    if (
      target &&
      (target.tagName === 'SELECT' ||
        (target.tagName === 'INPUT' && target instanceof HTMLInputElement && target.type === 'checkbox'))
    ) {
      return;
    }
    if (!scanArmed(store.get().state)) return;
    e.preventDefault();
    void this.runScan();
  }
}

/** One controller for the app's lifetime. */
export const controller = new Controller();
