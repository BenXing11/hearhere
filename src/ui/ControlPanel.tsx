import { useEffect, useState, useSyncExternalStore, type ReactNode } from 'react';

import { languages } from '../../shared/languages.mjs';
import BlurText from './BlurText';
import GlideSelect from './GlideSelect';
import LatticeLoader, { type LatticeStatus } from './LatticeLoader';
import Magnet from './Magnet';
import ShinyText from './ShinyText';
import { controller, store } from './controller';
import { scanArmed } from './status';
import './ControlPanel.css';

/* Control panel in the gap right of the capture frame, positioned and styled
   to match the supplied mockup ("buttons planned.png"): heading, three row
   buttons, one full-width scan button. All geometry lives in ControlPanel.css.

   The heading names the current mode (PROTOTYPE / DEMO) with ShinyText, and
   the line under it is the mode's instruction with BlurText - both from the
   supplied reactbits sources, driven by the app store. The mode name is two
   stacked ShinyText layers that cross-fade on a toggle, and the block is
   choreographed: the instruction line mounts only after the tagline above the
   frame has unfolded (taglineDone gates it), and the shine starts only when
   that line has finished appearing (subtitleDone unlocks it).

   The three rows are one family: they share the GlideSelect trigger's skin
   (surface, radius, inset ring, hover tint, press scale). The language row IS
   a GlideSelect (its trigger is the whole row, the dropdown opens below);
   with one camera the Camera row is a switch button, and with several it
   becomes a GlideSelect that also picks the device; the Mouse row is a switch
   button (locked on for the demo page, where the mouse is always the
   fingertip) for the mouse fallback in camera mode when no finger is seen.

   Nothing stops pointerdown here on purpose: the FaultyTerminal background
   listens on window, so every press - rows, dropdown options, scan, the
   frame's demo pill - triggers a degauss burst at the pointer. */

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
  disabled = false,
  hint,
  shortcut,
  onToggle
}: {
  icon: ReactNode;
  label: string;
  on: boolean;
  disabled?: boolean;
  hint?: string;
  shortcut?: string;
  onToggle: () => void;
}) {
  // The whole row is the switch; the track is a visual only, so the row can
  // never contain a nested interactive element.
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-keyshortcuts={shortcut}
      className="panel-row"
      disabled={disabled}
      title={hint}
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

/* The scan loader is the real one now: Scan and the Space shortcut both call
   controller.scan(), and the controller publishes every scan's lifecycle
   (start/done/error) to the store subscriber, so the LatticeLoader follows
   the scan itself rather than whichever control began it. Every start bumps
   scanRun so the loader remounts and its timer restarts at zero without
   replaying the wrapper's one-time entrance animation. Switching the input
   parks it back at idle - a language switch keeps the same page and scan, so
   the loader stays put - and idle always shows the frozen "No Scan yet"
   placeholder, so the box is never empty. */
type ScanView = LatticeStatus;

export default function ControlPanel({ taglineDone }: { taglineDone: boolean }) {
  const snap = useSyncExternalStore(store.subscribe, store.get);
  const demo = snap.mode === 'demo';
  const cameraOn = snap.mode === 'camera';
  /* One-way latch: the heading's shine (and its glow) stays off until the
     instruction line below it has finished its blur-in. */
  const [subtitleDone, setSubtitleDone] = useState(false);
  const [scan, setScan] = useState<ScanView>('idle');
  const [scanRun, setScanRun] = useState(0);

  // A new source means the last scan no longer describes it; a language
  // switch keeps the same page and scan, changing only the explanation.
  useEffect(() => {
    setScan('idle');
  }, [snap.mode]);

  // Follow scans from every source (button click or Space shortcut).
  useEffect(
    () =>
      controller.subscribeScan(event => {
        if (event === 'start') {
          setScan('working');
          setScanRun(r => r + 1);
        } else {
          setScan(event);
        }
      }),
    []
  );

  const startScan = () => {
    if (!scanArmed(store.get().state)) return;
    void controller.scan();
  };

  const mouseOn = demo ? true : snap.mouse;
  const multiCamera = snap.devices.length > 1;
  const pendingCamera = cameraOn && !snap.camera;
  const cameraValue = cameraOn
    ? snap.camera?.deviceId ?? snap.cameraId ?? '__pending'
    : 'off';
  const cameraKnown =
    snap.cameraId !== null && snap.devices.some(d => d.deviceId === snap.cameraId);
  const cameraOptions = [
    ...(pendingCamera && !cameraKnown
      ? [
          {
            value: snap.cameraId ?? '__pending',
            label: snap.state === 'error' ? 'Camera error' : 'Starting…'
          }
        ]
      : []),
    ...snap.devices.map((d, i) => ({
      value: d.deviceId || `camera-${i}`,
      label: d.label || `Camera ${i + 1}`
    })),
    { value: 'off', label: 'Off' }
  ];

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
              color="#ffffff"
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
              color="#ffffff"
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
              key={demo ? 'demo' : 'prototype'}
              text={
                demo
                  ? 'Point with your cursor, hold still to hear it'
                  : 'Keep the page still — only your fingertip needs to be in view'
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
              color="#9dacc1"
              fromColor="#1a85d9"
              onAnimationComplete={() => setSubtitleDone(true)}
            />
          )}
        </div>
      </div>

      <div className="panel-rows">
        {multiCamera ? (
          <GlideSelect
            className="panel-select panel-select--camera"
            lead={
              <>
                <CameraIcon />
                <span className="panel-label">Camera</span>
              </>
            }
            options={cameraOptions}
            value={cameraValue}
            onChange={value => {
              if (value === '__pending' || value === cameraValue) return;
              if (value === 'off') controller.setCamera(false);
              else controller.selectCamera(value.startsWith('camera-') ? undefined : value);
            }}
            ariaLabel="Camera"
            showTags={false}
            accentColor="#9acbf2"
            surfaceColor="#1c1c1f"
            highlightColor="#303033"
            textColor="#f5f5f5"
            size="lg"
            radius={12}
            menuWidth={220}
            placement="bottom"
            align="left"
            popDuration={190}
            glideDuration={270}
            rememberPosition={false}
          />
        ) : (
          <SwitchRow
            icon={<CameraIcon />}
            label={`Camera: ${cameraOn ? 'On' : 'Off'}`}
            on={cameraOn}
            onToggle={() => controller.setCamera(!cameraOn)}
          />
        )}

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
          options={languages.map(l => ({ value: l.id, label: l.label }))}
          value={snap.language}
          onChange={value => controller.setLanguage(value)}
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
          on={mouseOn}
          disabled={demo}
          hint={
            demo
              ? 'The mouse is always the fingertip on the demo page'
              : 'Let the mouse act as the fingertip when no finger is detected (M)'
          }
          shortcut="M"
          onToggle={() => controller.setMouse(!snap.mouse)}
        />
      </div>

      {/* Scan row: the cyan button takes a fixed share of the row and the
          outcome loader gets its own button box in the rest, to its right.
          The Magnet adds only a vertical pull (axis="y" removes sideways
          drift); colour, font and the centred icon+label are unchanged. The
          row-to-scan gap lives on the row (margin on the inner button would
          collapse through Magnet's divs). */}
      <div className="panel-scan-row">
        <Magnet
          className="panel-scan-magnet"
          axis="y"
          padding={120}
          magnetStrength={10}
          maxOffset={12}
          scale={1.02}
          spring={{ stiffness: 90, damping: 18, mass: 1 }}
        >
          <button
            type="button"
            className="panel-scan"
            aria-keyshortcuts="Space"
            title="Scan the page (Space)"
            disabled={!scanArmed(snap.state)}
            onClick={startScan}
          >
            <ScanIcon />
            Scan
          </button>
        </Magnet>

        {/* The loader box is always laid out - the same button skin as the
            three rows above, its right edge flush with theirs - and its
            content never disappears: every idle reset (first load, Demo off,
            camera switch) shows the static "No Scan yet" placeholder. Its
            squares use the same colour and idle opacity as the non-green
            cells of the Done mark, so the frozen state reads as the dim half
            of the same lattice. After a Scan click the live
            loader takes over, centred, re-keyed per run so its timer
            restarts at zero without replaying the entrance. */}
        <div className="panel-loader">
          {scan === 'idle' ? (
            <LatticeLoader
              status="idle"
              idleLabel="No Scan yet"
              pattern="orbit"
              grid={4}
              shape="square"
              color="#adb0b9"
              cellSize={5}
              gap={2}
              fontSize={11.5}
              idleOpacity={0.15}
              showTimer={false}
            />
          ) : (
            <div className="panel-loader-live">
              <LatticeLoader
                key={scanRun}
                status={scan}
                label={
                  scan === 'working' && snap.ocrProgress !== null
                    ? `Loading OCR ${Math.round(snap.ocrProgress * 100)}%`
                    : 'Scanning'
                }
                doneLabel="Done"
                errorLabel="ERROR"
                pattern="orbit"
                grid={4}
                shape="square"
                doneColor="#22c55e"
                errorColor="#ef4444"
                cellSize={5}
                gap={2}
                fontSize={11.5}
                step={90}
                idleOpacity={0.15}
                glow
                glowColor=""
                showTimer
              />
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
