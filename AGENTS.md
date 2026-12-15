# HearHere

A browser-based finger reader. A student points at a word on a printed page;
the word is highlighted and spoken. Holding still longer gives a simple
definition or a translation. For low-vision, dyslexic and second-language readers.

## Stack
- Vite + React + TypeScript (React owns the shell only; no other framework,
  no component library, plain CSS per component — tokens in src/ui/tokens.css)
- Tesseract.js (latest), English only
- MediaPipe Hand Landmarker (@mediapipe/tasks-vision), not the legacy Hands package
- Web speechSynthesis
- server/: one small Node (Express) service. Serves the built app and
  POST /api/explain. Groq openai/gpt-oss-20b: reasoning_effort "low",
  include_reasoning false, max_completion_tokens 1024, temperature 0.6,
  top_p 0.95, no system prompt, plain fetch (no SDK). GROQ_API_KEY comes
  from the environment (.env locally — gitignored, .env.example documents
  it; the Render dashboard in production). It never reaches browser code,
  logs or commits.

## Architecture
- Capture once, then point. No continuous OCR.
- src/core (camera, ocr, orientation, tracking, pointing, speech, explain,
  state) holds all logic and stays framework-free: it must not import React
  or anything from src/ui.
- One typed state store: idle, live, scanning, ready, hovering, committing,
  speaking, defining, error. React reads it with useSyncExternalStore.
- src/ui/controller.ts is the bridge: it owns all app logic and platform
  resources (camera stream, OCR worker, hand tracking, pointing machine,
  speech, definitions, demo mode) and imports no React. Components render
  the store and call controller actions — no logic inside components.
- All coordinates are in camera-image pixels. Never mirror the video.
- Scans try quarter-turn orientations (sideways camera mounts read as flipped
  garbage at ~40 mean confidence; upright reads ~90). The first candidate
  whose mean word confidence passes wins; the winner is remembered for the
  session. Boxes map back to camera pixels.
- shared/languages.mjs is the one source for the explain languages
  (Simple English, Tamil, Hindi, Spanish): the client picker and the server
  validator both import it, so they cannot drift.
- Demo mode: a bundled sample page image (public/demo) goes through the
  same OCR and pointing, with the mouse as the fingertip; no camera
  permission is requested. It is the default; the mode choice and language
  persist in localStorage. In dev, /api proxies to localhost:3000.

## Real-time rules (React)
- Per-frame work must NOT go through React state: fingertip position,
  hover outline, dwell ring, word-box highlighting, video/canvas drawing.
  The controller drives these imperatively on the overlay canvas.
- React owns only the shell: layout, buttons (scan, debug, mode), language
  picker, status messages, definition card (event-driven, not per-frame).
- Never remount the video element or overlay canvas; the stage mounts once
  and only attribute toggles are allowed on it.
- Camera stream, MediaPipe and Tesseract initialise once; the controller
  cleans them up on detach (streams stopped, loop stopped, listeners off).
- No StrictMode: double-mounting remounts the stage DOM and tears down
  the singleton camera/ML/OCR stack for no benefit — the per-frame path
  never passes through React. controller attach/detach stay idempotent
  anyway, so this can be revisited if React ever owns more state.

## Interaction rules
- Select the word whose horizontal span contains fingertip x and whose bottom
  edge is nearest above the fingertip, within a small tolerance and a maximum
  distance.
- Hover: outline only. Commit: 500 ms dwell (configurable 400-900) at low
  speed, then fill and speak.
- No commit while the raw fingertip speed is above about 150 px/s (configurable).
- Smooth the displayed fingertip; measure speed on the raw signal.
- After the word is spoken, keep the finger still ~1.5-2 s (from the start of
  the dwell; "still" means every sample in the window sits within a small
  radius of the window's mean) to request an explanation. The word and its
  whole line go to the server, so the meaning fits the context. The result
  shows in a card near the word that never covers the word or its line, and
  is spoken only when a voice for that language exists — otherwise text
  only. The request cancels when the hand leaves or the word changes;
  results are cached per language and word.
- Hand leaves: clear highlight, let the current word finish, cancel pending requests.
- Any word in any order. No reading cursor.
- Reading words aloud must keep working with no server and no connection.

## Deploy
- render.yaml: Node web service, `npm ci && npm run build`, `npm start`.
  The server listens on process.env.PORT and serves dist/ (Vite's output
  path is unchanged by the React plugin).
  GROQ_API_KEY is a dashboard-prompted env var (sync: false).

## Design system
- Tokens live in src/ui/tokens.css: colour (--bg #0E1116, --surface,
  --dots, --text, --text-muted at >= 4.5:1 on --bg, --accent #FFB547
  with --accent-ink, --paper, --border), type/spacing/radius scales and
  motion (--dur-fast/med/slow, --ease-out). Every shell colour and the
  overlay canvas palette come from these variables; no literal colours
  in component CSS (photographic black/white scrims and letterboxing
  excepted).
- Fonts: self-hosted via @fontsource only (no external requests). Body
  is Atkinson Hyperlegible at line-height 1.6; the welcome heading is
  Fraunces Variable (--font-display, optical sizing on). No other
  display use.
- Motion rules: UI transitions <= 400ms and always use the motion
  tokens; no scroll-jacking, no parallax; the only scroll-linked
  movement is the welcome's pinned expansion. Every animation rests
  under prefers-reduced-motion: dots static with no cursor reaction,
  the welcome renders in its final expanded state, all transitions
  suppressed.
- Background: React Bits DotGrid (src/ui/bits), fixed behind content,
  colours from --dots/--accent-faint, clickShock off, sleeps when
  settled and pauses when the tab hides. Sections fade it with
  --dots-opacity.
- Copied React Bits components live in src/ui/bits with a licence
  header (© 2026 David Haz, MIT + Commons Clause v1.0): free to use
  inside the app, never sold or redistributed as components
  themselves. Adaptations beyond props/colours/sizing are disclosed in
  each file header and the commit message.
- Section order: #welcome (scroll-expand), #why (Scroll Float lines),
  #demo-setup (prompt 3), #try-out (the working app). Demo mode stays
  the default; the camera never auto-starts.
- The Continue sequence: when the welcome expansion finishes, the
  PaperTransition overlay mounts — a React Bits PaperCrumple sheet
  ("press and hold to continue" inked on the paper). Holding crumples
  it (the component's own interaction); release triggers the wrapper's
  fall (~650 ms, exempt from the 400 ms cap like the crumple). While
  covered the page jumps instantly to #why and unlocks scroll after
  the fall. Quick taps are topped up to a minimum hold (PAPER_MIN_HOLD_MS
  in src/ui/config.ts) so every tap completes; Escape, the overlay's
  Continue button, a 20 s watchdog and any component error all exit
  cleanly (error → straight smooth scroll). Under reduced motion the
  overlay never mounts: the welcome's plain Continue scrolls straight
  to #why. three.js loads only in the PaperCrumple chunk, warmed just
  before the paper can appear — never on first page load.
- A small "Scroll" hint fades in ~2.5 s after the reveal and hides on
  the first scroll (src/ui/ScrollHint.tsx; prompt 3's skip button
  mounts at the hook marked there).

## Working rules
- Build only the stage I ask for, then stop.
- Check installed packages' type definitions instead of relying on memory.
- All tunable numbers live in one config file (src/core/config.ts); the
  server's own tunables sit at the top of server/index.js.
