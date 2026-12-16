import { useEffect, useRef, useState } from 'react';

import { demoImage, setMode, useDemoState } from './demoState';

/* Capture frame: the 16:9 box under the tagline. Self-contained on purpose -
   the intro entry does not import the app's src/core. It shows one of three
   things, driven by the shared demo state:

     - the pre-scanned demo page, when the frame's Demo pill is on
     - the webcam, when the control panel's Camera row is on
     - a quiet placeholder, when neither is on

   The pill inside the frame is the Demo switch; the camera is switched from
   the control panel. The two are mutually exclusive in demoState. */

// Same ideal resolution the app asks for; the browser falls back to the
// closest the webcam supports.
const IDEAL_WIDTH = 4096;
const IDEAL_HEIGHT = 3072;

type Status = 'off' | 'starting' | 'live' | 'error';

function describeCameraError(err: unknown): string {
  if (err instanceof Error) {
    if (err.message === 'no-media') {
      return 'This browser is not offering camera access. Open the page on localhost or HTTPS.';
    }
    if (err.message === 'no-track') {
      return 'The camera opened but delivered no video.';
    }
  }
  const name = err instanceof DOMException ? err.name : '';
  switch (name) {
    case 'NotAllowedError':
    case 'SecurityError':
      return 'Camera access was denied. Allow camera access in the address bar, then try again.';
    case 'NotFoundError':
    case 'DevicesNotFoundError':
      return 'No camera found. Connect a webcam, then try again.';
    case 'NotReadableError':
    case 'TrackStartError':
      return 'The camera is busy in another program. Close it, then try again.';
    case 'OverconstrainedError':
      return 'This camera cannot deliver the requested resolution.';
    default:
      return `Camera problem: ${err instanceof Error ? err.message : String(err)}`;
  }
}

/* Pre-scanned page. Rendered keyed by the current language, so switching
   the picker remounts it: it mounts fully transparent and fades in over
   the frame's black interior once the image has loaded (see .camera-demo
   in intro.css). The load gate means a slow decode shows black until it
   is ready and then fades - never a pop of a half-painted page. */
function DemoPage({ src }: { src: string }) {
  const [ready, setReady] = useState(false);
  return (
    <img
      className="camera-demo"
      src={src}
      alt="Pre-scanned sample page"
      draggable={false}
      data-ready={ready ? '' : undefined}
      onLoad={() => setReady(true)}
    />
  );
}

export default function CameraPreview() {
  const { mode, camera, language } = useDemoState();
  const demo = mode === 'demo';
  // The camera only runs in prototype mode; demoState guarantees the flag
  // drops when demo mode comes on, this is just belt and braces.
  const wantCamera = camera && !demo;

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  // Bumped on every start/retry, every switch-off and on unmount, so a
  // permission prompt or play() that resolves late can tell it is stale and
  // stop its own tracks.
  const attemptRef = useRef(0);
  const [status, setStatus] = useState<Status>('off');
  const [message, setMessage] = useState('');

  const release = () => {
    streamRef.current?.getTracks().forEach(track => track.stop());
    streamRef.current = null;
    if (videoRef.current) videoRef.current.srcObject = null;
  };

  const start = async () => {
    const attempt = ++attemptRef.current;
    release();
    setStatus('starting');
    setMessage('');

    if (!navigator.mediaDevices?.getUserMedia) {
      setStatus('error');
      setMessage(describeCameraError(new Error('no-media')));
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { width: { ideal: IDEAL_WIDTH }, height: { ideal: IDEAL_HEIGHT } },
        audio: false
      });
      if (attempt !== attemptRef.current) {
        stream.getTracks().forEach(track => track.stop());
        return;
      }
      const track = stream.getVideoTracks()[0];
      if (!track) {
        stream.getTracks().forEach(t => t.stop());
        throw new Error('no-track');
      }
      const video = videoRef.current;
      if (!video) {
        stream.getTracks().forEach(t => t.stop());
        return;
      }
      streamRef.current = stream;
      video.srcObject = stream;
      await video.play();
      if (attempt === attemptRef.current) setStatus('live');
    } catch (err) {
      if (attempt !== attemptRef.current) return;
      release();
      setStatus('error');
      setMessage(describeCameraError(err));
    }
  };

  // Only ask for the camera while it is wanted. Losing it (demo mode, the
  // panel toggle, unmount) invalidates any in-flight request and stops the
  // live tracks.
  useEffect(() => {
    if (!wantCamera) {
      attemptRef.current++;
      release();
      return undefined;
    }
    void start();
    return () => {
      attemptRef.current++;
      release();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wantCamera]);

  const live = wantCamera && status === 'live';

  return (
    <div
      className={`camera-frame${live ? ' camera-frame--live' : ''}`}
      role="region"
      aria-label="Capture frame"
    >
      <video
        ref={videoRef}
        className="camera-video"
        muted
        playsInline
        autoPlay
        aria-label="Webcam preview"
      />
      {demo && <DemoPage key={language} src={demoImage(language)} />}
      {!live && !demo && (
        <div
          className="camera-status"
          role={status === 'error' ? 'alert' : 'status'}
        >
          {status === 'starting' && <span>Starting camera…</span>}
          {(status === 'off' || (status === 'error' && !message)) && <span>Camera off</span>}
          {status === 'error' && message && (
            <>
              <span>{message}</span>
              <button type="button" className="camera-retry" onClick={() => void start()}>
                Try again
              </button>
            </>
          )}
        </div>
      )}
      {/* No stopPropagation here on purpose: the CursorGrid background listens
          for pointerdown on window, so toggling pulses the grid like every
          other press on the page. */}
      <button
        type="button"
        role="switch"
        aria-checked={demo}
        className="frame-toggle"
        onClick={() => setMode(demo ? 'prototype' : 'demo')}
      >
        <span className="frame-toggle-track" aria-hidden="true">
          <span className="frame-toggle-knob" />
        </span>
        Demo
      </button>
    </div>
  );
}
