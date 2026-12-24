import { useEffect, useLayoutEffect, useRef, useState } from 'react';

import ControlPanel from './ControlPanel';
import FaultyTerminal from './FaultyTerminal';
import FoldText from './FoldText';
import Lanyard from './Lanyard';
import SpecularButton from './SpecularButton';
import { Stage } from './Stage';
import WarpText from './WarpText';
import { controller, store } from './controller';
import './App.css';

/* Lanyard sizing. The badge keeps its ~237:150 landscape ratio (set in
   Lanyard.tsx) and hangs in the strip above/right of the panel, stopping a
   few pixels above the bottom of the panel's heading line (DEMO / PROTOTYPE)
   so it stays clear of the instruction text and controls. Height = the room
   from the rope-drop line to the heading's bottom minus LANYARD_CARD_SHRINK;
   the width follows the card's aspect ratio. Passing the height as Lanyard's
   `size` (fraction of the canvas height) makes the card render at exactly
   that many px, and leaves the rope length untouched because Lanyard derives
   the drop from strapLength. */
const LANYARD_STRAP_LENGTH = 0.4;
// Mirrors Lanyard.tsx frameView: mix(0.12, 0.42, strapLength) * 0.5.
const LANYARD_ROPE_DROP = (0.12 + 0.3 * LANYARD_STRAP_LENGTH) * 0.5;
const LANYARD_MAX_CARD_H = 240;
const LANYARD_MIN_CARD_H = 140;
// Shrinks the badge a few px without touching the rope: Lanyard derives the
// rope drop from strapLength, so the card top stays on the same line and the
// bottom edge rises by this much.
const LANYARD_CARD_SHRINK = 6;
// Overall badge scale: paired with the shorter 237:150 landscape card ratio,
// this keeps the card's width about where it was while trimming its height.
const LANYARD_CARD_SCALE = 0.695;
// The "Built for" button greets the visitor in the lanyard's place. On click
// it fades away gently, and this long after the click (ms) the lanyard starts
// its drop from above the page edge. After 11 s without any interaction the
// card is pulled back up and the button fades back in.
const LANYARD_REVEAL_DELAY = 1500;
const LANYARD_IDLE_MS = 11_000;

type LanyardPhase = 'button' | 'dismissing' | 'shown' | 'retracting';

/* The frosted box around the control panel (not the Built for / lanyard strip
   above it). Measured from the real panel box and padded on every side; the
   horizontal pad stays under the page gutter so the box never reaches the
   camera frame. */
const PANEL_VEIL_PAD_X = 14;
const PANEL_VEIL_PAD_Y = 16;

/**
 * The shell. Layout only — the stage mounts once and its DOM handles are lent
 * to the controller on mount; every panel reads the store it needs and all
 * app logic lives in the controller.
 */
export function App() {
  const video = useRef<HTMLVideoElement>(null);
  const demoPage = useRef<HTMLImageElement>(null);
  const overlayCanvas = useRef<HTMLCanvasElement>(null);
  const frame = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const v = video.current;
    const d = demoPage.current;
    const c = overlayCanvas.current;
    const f = frame.current;
    if (!v || !d || !c || !f) return;
    return controller.attach({ video: v, demoPage: d, overlayCanvas: c, frame: f });
  }, []);

  /* Page choreography: the panel's instruction line appears only after the
     tagline has finished unfolding, and the heading's shine waits for that
     line. FoldText reports completion through its onComplete. */
  const [taglineDone, setTaglineDone] = useState(false);

  const slotRef = useRef<HTMLDivElement>(null);
  const [lanyardSize, setLanyardSize] = useState(0.3);
  const veilRef = useRef<HTMLDivElement>(null);

  /* Keep the frosted panel box wrapped around the panel at every width and
     however the panel reflows (instruction wrap, extra camera row, loader). */
  useLayoutEffect(() => {
    const veil = veilRef.current;
    const tagline = slotRef.current?.parentElement?.querySelector<HTMLElement>('.tagline');
    const panel = tagline?.querySelector<HTMLElement>('.panel');
    if (!veil || !tagline || !panel) return undefined;
    const measure = () => {
      const rect = panel.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      veil.style.left = `${rect.left - PANEL_VEIL_PAD_X}px`;
      veil.style.top = `${rect.top - PANEL_VEIL_PAD_Y}px`;
      veil.style.width = `${rect.width + PANEL_VEIL_PAD_X * 2}px`;
      veil.style.height = `${rect.height + PANEL_VEIL_PAD_Y * 2}px`;
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(panel);
    observer.observe(tagline);
    window.addEventListener('resize', measure);
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', measure);
    };
  }, []);

  /* Lanyard cycle: hidden behind the "Built for" button -> click fades the
     button out -> delay -> lanyard drops in -> 11 s idle retracts it -> button
     fades back in. Any interaction resets the idle countdown. */
  const [lanyardPhase, setLanyardPhase] = useState<LanyardPhase>('button');
  const revealedOnce = useRef(false);
  const revealTimer = useRef<number | null>(null);
  const dismissBuiltBy = () => {
    if (lanyardPhase !== 'button') return;
    setLanyardPhase('dismissing');
    revealTimer.current = window.setTimeout(() => {
      revealTimer.current = null;
      revealedOnce.current = true;
      setLanyardPhase('shown');
    }, LANYARD_REVEAL_DELAY);
  };
  useEffect(
    () => () => {
      if (revealTimer.current !== null) window.clearTimeout(revealTimer.current);
    },
    []
  );

  const lanyardActive = lanyardPhase === 'dismissing' || lanyardPhase === 'shown';
  useEffect(() => {
    if (!lanyardActive) return undefined;
    let idleTimer = 0;
    const withdraw = () => {
      idleTimer = 0;
      setLanyardPhase((phase) =>
        phase === 'dismissing' || phase === 'shown' ? 'retracting' : phase
      );
    };
    const bump = () => {
      window.clearTimeout(idleTimer);
      idleTimer = window.setTimeout(withdraw, LANYARD_IDLE_MS);
    };
    bump();
    const events = [
      'pointermove',
      'pointerdown',
      'mousemove',
      'mousedown',
      'keydown',
      'wheel',
      'touchstart',
      'touchmove',
      'scroll'
    ] as const;
    events.forEach((type) =>
      window.addEventListener(type, bump, { capture: true, passive: true })
    );
    let last = store.get();
    const unsubscribe = store.subscribe((snap) => {
      if (
        snap.state !== last.state ||
        snap.words !== last.words ||
        snap.language !== last.language ||
        snap.mouse !== last.mouse ||
        snap.mode !== last.mode ||
        snap.demo !== last.demo
      ) {
        bump();
      }
      last = snap;
    });
    return () => {
      window.clearTimeout(idleTimer);
      events.forEach((type) =>
        window.removeEventListener(type, bump, { capture: true })
      );
      unsubscribe();
    };
  }, [lanyardActive]);

  useLayoutEffect(() => {
    const slot = slotRef.current;
    const panel = slot?.parentElement?.querySelector<HTMLElement>('.panel');
    if (!slot || !panel) return undefined;
    const heading = panel.querySelector<HTMLElement>('.panel-title-swap');
    if (!heading) return undefined;
    const measure = () => {
      const height = slot.clientHeight;
      if (!height) return;
      const restTop = slot.getBoundingClientRect().top + LANYARD_ROPE_DROP * height;
      const headingBottom = heading.getBoundingClientRect().bottom;
      const cardH =
        (Math.min(
          LANYARD_MAX_CARD_H,
          Math.max(LANYARD_MIN_CARD_H, headingBottom - restTop)
        ) -
          LANYARD_CARD_SHRINK) *
        LANYARD_CARD_SCALE;
      const next = Math.min(0.9, Math.max(0.15, cardH / height));
      setLanyardSize(prev => (Math.abs(prev - next) < 0.0005 ? prev : next));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(slot);
    observer.observe(heading);
    window.addEventListener('resize', measure);
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', measure);
    };
  }, []);

  return (
    <div className="pattern-page">
      {/* reactbits FaultyTerminal configured wrapper. Only changes: the demo's
          fixed 600px height becomes the full viewport behind the shell, and
          the internal buffer is capped at 1M pixels (~1386x780 at 16:9), half
          the old 2M budget, so the per-pixel shader stays affordable on
          HiDPI/4K full-screen. */}
      <div style={{ width: '100%', height: '100%', position: 'relative' }}>
        <FaultyTerminal
          tint="#9acbf2"
          glyphs="characters"
          scale={3.2}
          digitSize={1.65}
          timeScale={1.1}
          brightness={0.75}
          glow={0.5}
          persistence={0.6}
          mouseStrength={0.5}
          mouseGlow={0.6}
          curvature={0.1}
          vignette={0.52}
          clickEffect="degauss"
          scanlineIntensity={0.55}
          glitchAmount={2.9}
          noiseAmp={0.8}
          chromaticAberration={0.4}
          lightMode
          maxPixels={1_000_000}
        />
      </div>
      {/* Subtle frosted box behind the control panel. Sits above the terminal
          canvas (so the background is still visible, just a touch softer and
          dimmer inside the box) and below the shell, with pointer events off
          so clicks still reach the window-level degauss listener. */}
      <div className="panel-veil" ref={veilRef} aria-hidden="true" />
      {/* Wordmark, top left. */}
      <div className="logo">
        <WarpText
          text="HearHere"
          warpStrength={0.08}
          warpScale={0.8}
          speed={0.55}
          lens="bulge"
          pointerInfluence={0.2}
          pointerStrength={0.25}
          refraction={0.018}
          chromatic={0.3}
          idleDrift={0.2}
          ripple
          clickRipple
          intro
          fontSize="clamp(2.5rem, 7.2vw, 7rem)"
          fontWeight={800}
          style={{ height: '1.45em' }}
          color={null}
          letterSpacing="-0.06em"
        />
      </div>
      {/* Stage under the wordmark: .lead hugs the tagline, so it ends exactly
          at the camera frame's right edge. The second column is the lanyard
          strip; the control panel is positioned from .tagline's own box. */}
      <div className="stage">
        <div className="lead">
          <div className="tagline">
            <FoldText
              text="Point at any word to hear it. Hold still to understand it."
              color="#9dacc1"
              fontWeight={400}
              fontSize="clamp(0.4rem, 1.8vw, 1.9rem)"
              onComplete={() => setTaglineDone(true)}
            />
            {/* Capture frame: a 16:9 frame exactly as wide as the tagline
                showing the demo page, the webcam, or the camera-off
                placeholder, plus the overlay canvas and definition card. */}
            <Stage
              videoRef={video}
              demoRef={demoPage}
              canvasRef={overlayCanvas}
              frameRef={frame}
            />
            <ControlPanel taglineDone={taglineDone} />
          </div>
        </div>
        {/* Lanyard: the column starts at the frame's right edge and its
            canvas runs down over the panel, so the card can be dragged across
            the panel's text and buttons. Lanyard clips the canvas's paint/hit
            region to the card, ring, clamp and strap every frame. Its rest
            size is solved in the effect above so the card hangs with its
            bottom level with the DEMO/PROTOTYPE heading at every width;
            strapLength 0.4 leaves a stretch of rope visible above the clamp.
            The landscape AccessED Hacks badge is the front, and the landscape
            portrait is the back; the original portrait-format artwork stays
            alongside it. Until "Built for" is clicked the lanyard is hidden
            and that button sits in its place. */}
        <div
          className="lanyard-slot"
          ref={slotRef}
          data-revealed={
            lanyardPhase === 'shown' || lanyardPhase === 'retracting' ? '' : undefined
          }
        >
          {lanyardPhase !== 'shown' && lanyardPhase !== 'retracting' && (
            <div
              className="built-by-slot"
              data-dismissed={lanyardPhase === 'dismissing' ? '' : undefined}
              data-return={
                lanyardPhase === 'button' && revealedOnce.current ? '' : undefined
              }
            >
              <SpecularButton
                size="lg"
                radius={18}
                tint="#ffffff"
                tintOpacity={0.04}
                textColor="#f5f5f5"
                lineColor="#9acbf2"
                baseColor="#525252"
                intensity={1.3}
                idleIntensity={0.35}
                shineSize={17}
                shineFade={74}
                thickness={1.2}
                glow={1}
                followMouse
                proximity={250}
                autoAnimate
                speed={0.9}
                onClick={dismissBuiltBy}
              >
                Built for
              </SpecularButton>
            </div>
          )}
          <Lanyard
            frontImage="/lanyard-accessed-landscape.png"
            backImage="/lanyard-portrait-landscape.png"
            orientation="landscape"
            size={lanyardSize}
            anchor="right"
            strapLength={LANYARD_STRAP_LENGTH}
            breeze={1}
            interactive={lanyardPhase === 'shown'}
            revealed={lanyardPhase === 'shown'}
            onWithdrawn={() => setLanyardPhase('button')}
          />
        </div>
      </div>
    </div>
  );
}
