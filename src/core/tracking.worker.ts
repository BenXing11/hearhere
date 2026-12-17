import { FilesetResolver, HandLandmarker } from '@mediapipe/tasks-vision';

/**
 * Hand tracking worker: MediaPipe's WASM/model load and per-frame inference
 * all run here, off the main thread, on the CPU (WASM/XNNPACK) delegate.
 * The GPU delegate is deliberately avoided: its graph/shaders compile lazily
 * on the first inference, stalling the compositor for seconds right after
 * camera permission is accepted. The main thread only hands over a
 * downscaled ImageBitmap per video frame and receives the fingertip sample
 * in camera-image pixels.
 */

export interface TrackingInitMessage {
  type: 'init';
  wasmPath: string;
  modelPath: string;
  numHands: number;
  minHandDetectionConfidence: number;
  minTrackingConfidence: number;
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
}

export interface TrackingSampleMessage {
  type: 'sample';
  id: number;
  t: number;
  present: boolean;
  x: number;
  y: number;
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

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

async function createLandmarker(init: TrackingInitMessage): Promise<HandLandmarker> {
  const fileset = await FilesetResolver.forVisionTasks(init.wasmPath);
  return HandLandmarker.createFromOptions(fileset, {
    baseOptions: { modelAssetPath: init.modelPath, delegate: 'CPU' },
    runningMode: 'VIDEO',
    numHands: init.numHands,
    minHandDetectionConfidence: init.minHandDetectionConfidence,
    minTrackingConfidence: init.minTrackingConfidence,
  });
}

async function initialize(init: TrackingInitMessage): Promise<void> {
  options = init;
  try {
    landmarker = await createLandmarker(init);
    scope.postMessage({ type: 'ready' });
  } catch (err) {
    scope.postMessage({ type: 'error', message: errorMessage(err) });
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
    } catch {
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
