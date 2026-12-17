import { FilesetResolver, HandLandmarker } from '@mediapipe/tasks-vision';

/**
 * Hand tracking worker: MediaPipe's WASM/model load, GPU/CPU fallback and
 * per-frame inference all run here, off the main thread. The main thread
 * only hands over a downscaled ImageBitmap per video frame and receives the
 * fingertip sample in camera-image pixels.
 */

export type TrackingDelegate = 'GPU' | 'CPU';

export interface TrackingInitMessage {
  type: 'init';
  wasmPath: string;
  modelPath: string;
  numHands: number;
  minHandDetectionConfidence: number;
  minTrackingConfidence: number;
  cpuFallbackAfterErrors: number;
}

export interface TrackingFrameMessage {
  type: 'frame';
  id: number;
  bitmap: ImageBitmap;
  /** Capture time on the main thread's performance clock, ms. */
  t: number;
  /** Full camera-image size, for mapping normalized landmarks back. */
  vw: number;
  vh: number;
}

export type TrackingRequest = TrackingInitMessage | TrackingFrameMessage;

export interface TrackingReadyMessage {
  type: 'ready';
  delegate: TrackingDelegate;
}

export interface TrackingSampleMessage {
  type: 'sample';
  id: number;
  t: number;
  present: boolean;
  x: number;
  y: number;
  delegate: TrackingDelegate;
}

/** Reply that releases the main thread's single in-flight frame slot. */
export interface TrackingFrameDoneMessage {
  type: 'frameDone';
  id: number;
}

export interface TrackingErrorMessage {
  type: 'error';
  message: string;
}

export type TrackingResponse =
  | TrackingReadyMessage
  | TrackingSampleMessage
  | TrackingFrameDoneMessage
  | TrackingErrorMessage;

export type TrackingFrameReply = TrackingSampleMessage | TrackingFrameDoneMessage;

interface WorkerScope {
  onmessage: ((event: MessageEvent<TrackingRequest>) => void) | null;
  postMessage(message: TrackingResponse): void;
}

const scope = self as unknown as WorkerScope;
const workerGlobal = self as unknown as { importScripts: (url: string) => void };

/**
 * MediaPipe's Emscripten loader is a classic script that publishes
 * self.ModuleFactory via importScripts(). Module workers (how Vite serves
 * this file in dev) expose importScripts but throw TypeError. Synchronous
 * XHR is allowed in workers, and indirect eval runs in the worker's global
 * scope, so the loader still defines its factory there.
 */
workerGlobal.importScripts = (url: string): void => {
  const xhr = new XMLHttpRequest();
  xhr.open('GET', url, false);
  xhr.send();
  if (!((xhr.status >= 200 && xhr.status < 300) || xhr.status === 0)) {
    throw new Error(`Failed to load ${url} (${xhr.status})`);
  }
  (0, eval)(xhr.responseText);
};

const FINGERTIP = 8; // INDEX_FINGER_TIP

let options: TrackingInitMessage | null = null;
let landmarker: HandLandmarker | null = null;
let delegateUsed: TrackingDelegate = 'GPU';
let cpuFallbackTried = false;
let consecutiveErrors = 0;

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

async function createLandmarker(
  init: TrackingInitMessage,
  delegate: TrackingDelegate,
): Promise<HandLandmarker> {
  const fileset = await FilesetResolver.forVisionTasks(init.wasmPath);
  return HandLandmarker.createFromOptions(fileset, {
    baseOptions: { modelAssetPath: init.modelPath, delegate },
    runningMode: 'VIDEO',
    numHands: init.numHands,
    minHandDetectionConfidence: init.minHandDetectionConfidence,
    minTrackingConfidence: init.minTrackingConfidence,
  });
}

async function initialize(init: TrackingInitMessage): Promise<void> {
  options = init;
  try {
    try {
      landmarker = await createLandmarker(init, 'GPU');
      delegateUsed = 'GPU';
    } catch {
      landmarker = await createLandmarker(init, 'CPU');
      delegateUsed = 'CPU';
    }
    scope.postMessage({ type: 'ready', delegate: delegateUsed });
  } catch (err) {
    scope.postMessage({ type: 'error', message: errorMessage(err) });
  }
}

/** Swap the GPU landmarker for a CPU one after repeated inference failures. */
async function fallBackToCpu(): Promise<void> {
  if (cpuFallbackTried || delegateUsed === 'CPU' || !options) return;
  cpuFallbackTried = true;
  const failed = landmarker;
  landmarker = null; // frames are skipped until the swap completes
  try {
    landmarker = await createLandmarker(options, 'CPU');
    delegateUsed = 'CPU';
    failed?.close();
  } catch {
    // CPU also failed: the loop keeps skipping frames, as before.
  }
}

function onFrame(msg: TrackingFrameMessage): void {
  const bitmap = msg.bitmap;
  try {
    if (!landmarker || !options) {
      scope.postMessage({ type: 'frameDone', id: msg.id });
      return;
    }

    let present = false;
    let x = 0;
    let y = 0;
    try {
      const result = landmarker.detectForVideo(bitmap, msg.t);
      const tip = result.landmarks[0]?.[FINGERTIP];
      if (tip) {
        present = true;
        // Normalized in the fed copy -> full camera-image pixels.
        x = tip.x * msg.vw;
        y = tip.y * msg.vh;
      }
      consecutiveErrors = 0;
    } catch {
      consecutiveErrors += 1;
      if (consecutiveErrors >= options.cpuFallbackAfterErrors) {
        consecutiveErrors = 0;
        void fallBackToCpu();
      }
      // Release the main thread's in-flight slot; skip this frame's sample.
      scope.postMessage({ type: 'frameDone', id: msg.id });
      return;
    }

    scope.postMessage({
      type: 'sample',
      id: msg.id,
      t: msg.t,
      present,
      x,
      y,
      delegate: delegateUsed,
    });
  } finally {
    bitmap.close();
  }
}

scope.onmessage = (event: MessageEvent<TrackingRequest>): void => {
  const msg = event.data;
  if (msg.type === 'init') {
    void initialize(msg);
    return;
  }
  onFrame(msg);
};
