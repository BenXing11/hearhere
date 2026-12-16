import { useLayoutEffect, useRef, useState } from 'react';

import CameraPreview from './CameraPreview';
import ControlPanel from './ControlPanel';
import CursorGrid from './CursorGrid';
import FoldText from './FoldText';
import Lanyard from './Lanyard';
import WarpText from './WarpText';

/* Lanyard sizing. The slot is the top strip plus the reach below the panel
   (see .lanyard-slot in intro.css), so the card's canvas is taller than the
   strip. At strapLength 0.4 Lanyard's rope drop is its fraction
   mix(0.12, 0.42, 0.4) * 0.5 = 0.12 of the canvas — enough strap shows above
   the clamp to read as a rope; the rest of the strip minus this gap is the
   card. The size is solved from the measured strip/canvas heights so the
   card stays above the panel at every width and its drop still clears the
   canvas bottom. A smaller rest gap leaves the card a touch bigger with the
   rope length unchanged. */
const LANYARD_REST_GAP = 4;
const LANYARD_MIN_DROP = 0.12;

export default function Intro() {
  /* Page choreography: the panel's instruction line appears only after the
     tagline has finished unfolding, and the heading's shine waits for that
     line. FoldText reports completion through its onComplete. */
  const [taglineDone, setTaglineDone] = useState(false);

  const slotRef = useRef<HTMLDivElement>(null);
  const [lanyardSize, setLanyardSize] = useState(0.3);

  useLayoutEffect(() => {
    const slot = slotRef.current;
    const panel = slot?.parentElement?.querySelector('.panel');
    if (!slot || !panel) return undefined;
    const measure = () => {
      const height = slot.clientHeight;
      if (!height) return;
      const strip = panel.getBoundingClientRect().top - slot.getBoundingClientRect().top;
      const next = Math.min(
        0.9,
        Math.max(0.15, (strip - LANYARD_REST_GAP) / height - LANYARD_MIN_DROP)
      );
      setLanyardSize(prev => (Math.abs(prev - next) < 0.0005 ? prev : next));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(slot);
    window.addEventListener('resize', measure);
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', measure);
    };
  }, []);

  return (
    <div className="pattern-page">
      {/* reactbits configured wrapper. Only change: the demo's fixed
          600px height becomes the full viewport. The click pulse is paced to
          CursorGrid's own 1.4 s reveal so both animations run at the same
          speed. */}
      <div style={{ width: '100%', height: '100%', position: 'relative' }}>
        <CursorGrid
          cellSize={60}
          color="#afd3ef"
          highlight="area"
          gridStyle="lines"
          radius={140}
          holdTime={300}
          fadeDuration={800}
          fillOpacity={0.06}
          gridOpacity={0.08}
          spotlight={0.6}
          clickPulse
          pulseDuration={1.4}
        />
      </div>
      {/* Wordmark, top left. Configured call kept exact except the size
          and box height: font clamp stepped down (max 7rem instead of
          9rem) and height 1.45em instead of 320px, so the box tracks the
          word and the word sits just inside its gutter on both axes. */}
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
      {/* Tagline under the wordmark. Weight lowered from FoldText's
          default 800 to 400 so it reads as a light subtitle. Colour is
          #9dacc1 (the supplied #94a3b8 lifted by +9 per channel) so it
          holds against the black ground while staying clearly dimmer
          than the #f0f1f3 wordmark. Font size is vw-based so the line
          stays single-line at every viewport width (~33em at weight
          400). */}
      {/* Stage under the wordmark: .lead hugs the tagline, so it ends
          exactly at the camera frame's right edge. The second column is the
          lanyard strip; the holo card that used to sit top right stays
          parked - its files, logo image and .holo-slot styles stay in
          intro/ for later. */}
      <div className="stage">
        <div className="lead">
          <div className="tagline">
            <FoldText
              text="A different way to read, No Braille required! Just point at the words with your finger"
              color="#9dacc1"
              fontWeight={400}
              fontSize="clamp(0.4rem, 1.8vw, 1.9rem)"
              onComplete={() => setTaglineDone(true)}
            />
            {/* Capture frame: a 16:9 frame exactly as wide as the tagline
                (it is a child of .tagline, so left/right: 0 tracks the text
                width at every viewport) showing the demo page or the webcam.
                The control panel in the gap right of it is positioned the
                same way, from .tagline's own box. */}
            <CameraPreview />
            <ControlPanel taglineDone={taglineDone} />
          </div>
        </div>
        {/* Lanyard: the column starts at the frame's right edge and its
            canvas now runs down over the panel (see .lanyard-slot in
            intro.css), so the card can be dragged across the panel's text
            and buttons. Lanyard clips the canvas's paint/hit region to the
            card, ring, clamp and strap every frame, so only those parts
            cover or catch the panel. Its rest size is solved in the effect
            above so the card still hangs clear above the panel at every
            width; strapLength 0.4 leaves a stretch of rope visible above the
            clamp. The new front/back art is cover-fitted; the color back is
            active, and /lanyard-back-mono.png sits ready for a one-line
            swap. */}
        <div className="lanyard-slot" ref={slotRef}>
          <Lanyard
            frontImage="/lanyard-front.png"
            backImage="/lanyard-back-color.png"
            size={lanyardSize}
            anchor="right"
            strapLength={0.4}
            breeze={1}
          />
        </div>
      </div>
    </div>
  );
}
