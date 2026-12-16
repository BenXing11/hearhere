import { useEffect, useRef, useState, type ReactNode } from 'react';

import BlurText from './BlurText';
import GlideSelect from './GlideSelect';
import LatticeLoader from './LatticeLoader';
import Magnet from './Magnet';
import ShinyText from './ShinyText';
import { LANGUAGES, setCamera, setLanguage, setMouse, useDemoState } from './demoState';
import './ControlPanel.css';

/* Control panel in the gap right of the capture frame, positioned and styled
   to match the supplied mockup ("buttons planned.png"): heading, three row
   buttons, one full-width scan button. All geometry lives in ControlPanel.css.

   The heading names the current mode (PROTOTYPE / DEMO) with ShinyText, and
   the line under it is the mode's instruction with BlurText - both from the
   supplied reactbits sources, driven by the shared demo state. The mode name
   is two stacked ShinyText layers that cross-fade on a toggle, and the block
   is choreographed: the instruction line mounts only after the tagline above
   the frame has unfolded (taglineDone gates it), and the shine starts only
   when that line has finished appearing (subtitleDone unlocks it).

   The three rows are one family: they share the GlideSelect trigger's skin
   (surface, radius, inset ring, hover tint, press scale). The language row IS
   a GlideSelect (its trigger is the whole row, the dropdown opens below);
   the camera and mouse rows are single buttons with the switch as a visual,
   so the whole row is the hit target. Only the language row drops down.

   Nothing stops pointerdown here on purpose: the CursorGrid background
   listens on window, so every press - rows, dropdown options, scan, the
   frame's demo pill - pulses the grid at the pointer. */

const ICON_PROPS = {
  width: 16,
  height: 16,
  viewBox: '0 0 24 24',
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 1.8,
  strokeLinecap: 'round',
  strokeLinejoin: 'round',
  'aria-hidden': true
} as const;

function CameraIcon() {
  return (
    <svg {...ICON_PROPS}>
      <path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z" />
      <circle cx="12" cy="13" r="4" />
    </svg>
  );
}

function LanguageIcon() {
  return (
    <svg {...ICON_PROPS}>
      <path d="m5 8 6 6" />
      <path d="m4 14 6-6-2-3" />
      <path d="M2 5h12" />
      <path d="M7 2h1" />
      <path d="m22 22-5-10-5 10" />
      <path d="M14 18h6" />
    </svg>
  );
}

function MouseIcon() {
  return (
    <svg {...ICON_PROPS}>
      <rect x="6.5" y="2.5" width="11" height="19" rx="5.5" />
      <path d="M12 6.5v3" />
    </svg>
  );
}

function ScanIcon() {
  return (
    <svg {...ICON_PROPS} width={18} height={18}>
      <path d="M3 7V5.5A2.5 2.5 0 0 1 5.5 3H7" />
      <path d="M17 3h1.5A2.5 2.5 0 0 1 21 5.5V7" />
      <path d="M21 17v1.5a2.5 2.5 0 0 1-2.5 2.5H17" />
      <path d="M7 21H5.5A2.5 2.5 0 0 1 3 18.5V17" />
      <path d="M7 12h10" />
    </svg>
  );
}

function SwitchRow({
  icon,
  label,
  on,
  onToggle
}: {
  icon: ReactNode;
  label: string;
  on: boolean;
  onToggle: () => void;
}) {
  // The whole row is the switch; the track is a visual only, so the row can
  // never contain a nested interactive element.
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      className="panel-row"
      onClick={onToggle}
    >
      {icon}
      <span className="panel-label">{label}</span>
      <span className="panel-switch-track" aria-hidden="true">
        <span className="panel-switch-knob" />
      </span>
    </button>
  );
}

/* The pretend scan: the button is still a placeholder, but its loader below
   is real theatre. A click runs "Scanning" for SCAN_MS, then settles by
   whether the frame had a source at click time - the demo page or a camera
   means done, an empty frame means error. Two full orbit cycles at the
   configured step (8 units x 90ms x 1.2 scale = 864ms each). */
type ScanStatus = 'idle' | 'working' | 'done' | 'error';
const SCAN_MS = 1800;

export default function ControlPanel({ taglineDone }: { taglineDone: boolean }) {
  const { mode, camera, language, mouse } = useDemoState();
  const demo = mode === 'demo';
  /* One-way latch: the heading's shine (and its glow) stays off until the
     instruction line below it has finished its blur-in. */
  const [subtitleDone, setSubtitleDone] = useState(false);
  const [scan, setScan] = useState<ScanStatus>('idle');
  // Bumped on every click so the loader remounts and its timer restarts at
  // zero without replaying the wrapper's one-time entrance animation.
  const [scanRun, setScanRun] = useState(0);
  const scanTimer = useRef<number | undefined>(undefined);

  const startScan = () => {
    clearTimeout(scanTimer.current);
    const outcome: ScanStatus = demo || camera ? 'done' : 'error';
    setScan('working');
    setScanRun(run => run + 1);
    scanTimer.current = setTimeout(() => setScan(outcome), SCAN_MS);
  };

  // Never leave a pending scan behind if the panel unmounts mid-run.
  useEffect(() => () => clearTimeout(scanTimer.current), []);

  return (
    <div className="panel">
      <div className="panel-heading">
        {/* Mode name as two stacked ShinyText layers sharing one grid cell,
            so a toggle cross-fades PROTOTYPE <-> DEMO instead of editing the
            text in place. The inactive layer is hit-transparent and hidden
            from assistive tech. Both instances are gated by the same latch,
            so whichever word is visible starts its sweep on the same frame
            and the highlight sits at the same position in it. */}
        <div className="panel-title-swap">
          <div
            className="panel-title-layer"
            data-active={demo ? undefined : ''}
            aria-hidden={demo ? true : undefined}
          >
            <ShinyText
              text="PROTOTYPE"
              color="#b5b5b5"
              shineColor="#ffffff"
              speed={3}
              shineWidth={40}
              softness={0.8}
              trigger="loop"
              glow={0.2}
              direction="right"
              followPointer
              pauseOnHover
              className="panel-title"
              disabled={!subtitleDone}
            />
          </div>
          <div
            className="panel-title-layer"
            data-active={demo ? '' : undefined}
            aria-hidden={demo ? undefined : true}
          >
            <ShinyText
              text="DEMO"
              color="#b5b5b5"
              shineColor="#ffffff"
              speed={3}
              shineWidth={40}
              softness={0.8}
              trigger="loop"
              glow={0.2}
              direction="right"
              followPointer
              pauseOnHover
              className="panel-title"
              disabled={!subtitleDone}
            />
          </div>
        </div>

        {/* The instruction line mounts only once the tagline has finished
            unfolding; the slot below owns its gap and height, so the rows
            never move. Its blur-in completion unlocks the heading's shine.
            Keyed on the mode so the blur-in replays whenever it flips. */}
        <div className="panel-sub-slot">
          {taglineDone && (
            <BlurText
              key={mode}
              text={
                demo
                  ? 'Point with your cursor, hold still to hear it'
                  : 'Keep your camera and page completely still'
              }
              effect="tilt"
              animateBy="words"
              direction="bottom"
              staggerFrom="start"
              trigger="load"
              delay={40}
              stepDuration={0.45}
              blur={8}
              distance={25}
              className="panel-sub"
              color="#9ea1a8"
              fromColor="#1a85d9"
              onAnimationComplete={() => setSubtitleDone(true)}
            />
          )}
        </div>
      </div>

      <div className="panel-rows">
        <SwitchRow
          icon={<CameraIcon />}
          label={`Camera: ${camera ? 'On' : 'Off'}`}
          on={camera}
          onToggle={() => setCamera(!camera)}
        />

        {/* The language row is a GlideSelect whose trigger fills the row; the
            lead prop carries the same icon + label as its two siblings. */}
        <GlideSelect
          className="panel-select"
          lead={
            <>
              <LanguageIcon />
              <span className="panel-label">Language</span>
            </>
          }
          options={LANGUAGES.map(l => ({ value: l.id, label: l.label }))}
          value={language}
          onChange={value => setLanguage(value)}
          ariaLabel="Language"
          showTags={false}
          accentColor="#9acbf2"
          surfaceColor="#1c1c1f"
          highlightColor="#303033"
          textColor="#f5f5f5"
          size="lg"
          radius={12}
          menuWidth={176}
          placement="bottom"
          align="left"
          popDuration={190}
          glideDuration={270}
          rememberPosition={false}
        />

        <SwitchRow
          icon={<MouseIcon />}
          label="Mouse"
          on={mouse}
          onToggle={() => setMouse(!mouse)}
        />
      </div>

      {/* Scan keeps its colour, font and centred icon+label; the Magnet only
          adds the springy pull toward the pointer. */}
      <Magnet
        className="panel-scan-magnet"
        style={{ width: '100%', display: 'block' }}
        padding={120}
        magnetStrength={10}
        maxOffset={12}
        scale={1.02}
        spring={{ stiffness: 90, damping: 18, mass: 1 }}
      >
        <button type="button" className="panel-scan" onClick={startScan}>
          <ScanIcon />
          Scan
        </button>
      </Magnet>

      {/* Appears below the button only after the first scan, gently; every
          further scan re-keys the loader so its timer restarts at zero
          without replaying the wrapper's entrance. */}
      {scan !== 'idle' && (
        <div className="panel-loader">
          <LatticeLoader
            key={scanRun}
            status={scan}
            label="Scanning"
            doneLabel="Done"
            errorLabel="ERROR"
            pattern="orbit"
            grid={3}
            shape="square"
            doneColor="#22c55e"
            errorColor="#ef4444"
            cellSize={6}
            gap={2}
            fontSize={14}
            step={90}
            idleOpacity={0.15}
            glow
            glowColor=""
            showTimer
          />
        </div>
      )}
    </div>
  );
}
