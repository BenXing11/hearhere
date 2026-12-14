import { config } from './config';

/**
 * Camera access: open a stream at the highest resolution the device will
 * deliver, and enumerate video inputs (DroidCam shows up as an ordinary
 * webcam). No DOM here — callers attach the returned MediaStream.
 */

export interface OpenedCamera {
  deviceId: string;
  label: string;
  width: number;
  height: number;
  stream: MediaStream;
}

export function cameraApiAvailable(): boolean {
  return typeof navigator !== 'undefined' && !!navigator.mediaDevices?.getUserMedia;
}

export async function openCamera(deviceId?: string): Promise<OpenedCamera> {
  if (!cameraApiAvailable()) throw new Error('no-media');
  const video: MediaTrackConstraints = {
    width: { ideal: config.camera.idealWidth },
    height: { ideal: config.camera.idealHeight },
  };
  if (deviceId) video.deviceId = { exact: deviceId };

  const stream = await navigator.mediaDevices.getUserMedia({ video, audio: false });
  const track = stream.getVideoTracks()[0];
  if (!track) {
    stream.getTracks().forEach((t) => t.stop());
    throw new Error('no-track');
  }
  const settings = track.getSettings();
  return {
    deviceId: settings.deviceId ?? deviceId ?? '',
    label: track.label,
    width: settings.width ?? 0,
    height: settings.height ?? 0,
    stream,
  };
}

export async function listCameras(): Promise<MediaDeviceInfo[]> {
  if (!navigator.mediaDevices?.enumerateDevices) return [];
  const all = await navigator.mediaDevices.enumerateDevices();
  return all.filter((d) => d.kind === 'videoinput');
}

/** Turn a getUserMedia failure into a clear, actionable message. */
export function describeCameraError(err: unknown): string {
  if (err instanceof Error) {
    if (err.message === 'no-media') {
      return 'This browser is not offering camera access. Serve the page from localhost (npm run dev) or HTTPS, in Chrome or Edge.';
    }
    if (err.message === 'no-track') {
      return 'The camera opened but delivered no video. Press Try again.';
    }
  }
  const name = err instanceof DOMException ? err.name : '';
  switch (name) {
    case 'NotAllowedError':
    case 'SecurityError':
      return 'Camera access was denied. Click the camera icon in the address bar, choose "Always allow", then press Try again.';
    case 'NotFoundError':
    case 'DevicesNotFoundError':
      return 'No camera found. For DroidCam: open the DroidCam app on your phone and the DroidCam client on this computer, then press Try again. A USB webcam works too.';
    case 'NotReadableError':
    case 'TrackStartError':
      return 'The camera is busy in another program (the DroidCam client can cause this). Close the other program, then press Try again.';
    case 'OverconstrainedError':
      return 'This camera cannot deliver the requested resolution. Press Try again — if it repeats, reconnect the camera.';
    default:
      return `Camera problem: ${err instanceof Error ? err.message : String(err)} — press Try again.`;
  }
}
