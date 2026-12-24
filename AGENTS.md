# HearHere

A browser-based finger reader. A student points at a word on a printed page;
the word is highlighted and spoken. Holding still longer gives a simple
definition or a translation. For low-vision, dyslexic and second-language readers.

## Stack
- Vite + React + TypeScript (React owns the shell only; no other framework,
  no component library, plain CSS per component — tokens in src/ui/tokens.css)
- Tesseract.js (latest), English only, loaded lazily on the first Scan
- Finger-only tracking: a dedicated Web Worker compares each camera frame
  with the scanned page reference (no ML model or MediaPipe dependency)
- Web speechSynthesis
- Supplied reactbits UI components (FaultyTerminal, WarpText, FoldText,
  ShinyText, BlurText, GlideSelect, SpecularButton, Lanyard, Magnet,
  LatticeLoader) are vendored in src/ui; their sources/configs live in
  reactbits/.
- server/: one small Node (Express) service. Serves the built app and
  POST /api/explain. Groq openai/gpt-oss-20b: reasoning_effort "low",
  include_reasoning false, max_completion_tokens 1024, temperature 0.6,
  top_p 0.95, no system prompt, plain fetch (no SDK). GROQ_API_KEY comes
  from the environment (.env locally — gitignored, .env.example documents
  it; the Render dashboard in production). It never reaches browser code,
  logs or commits.

## Architecture
- No debug panel or debug toggle: the shell exposes scan, camera/demo, mouse
  and language controls only.
- Capture once, then point. No continuous OCR.
- src/core (camera, ocr, orientation, finger tracking, pointing, line sweep,
  syllables, speech, explain, state) holds all logic and stays framework-free:
  it must not import React or anything from src/ui.
- One typed state store: idle, live, scanning, ready, hovering, committing,
  speaking, defining, error. React reads it with useSyncExternalStore.
- src/ui/controller.ts is the bridge: it owns all app logic and platform
  resources (camera stream, OCR worker, finger tracking, pointing machine,
  speech, definitions, demo mode) and imports no React. Components render
  the store and call controller actions — no logic inside components.
- All coordinates are in camera-image pixels. Never mirror the video.
- Finger tracking runs in a dedicated Web Worker (src/core/finger.worker.ts,
  driven by src/core/fingerTracking.ts): the scanned page (downscaled to
  480 px wide) is kept as the reference, and anything that differs from it is
  the hand; per-frame pixel work stays off the main thread. The main thread
  posts one downscaled ImageBitmap per new video frame (at most one in flight;
  frames are dropped while the worker is busy) and the worker maps the
  fingertip back to camera-image pixels. It starts lazily on the first camera
  open and is terminated on detach. Because the scanned frame is the
  reference, a moved page or lighting change is reported as unstable.
- The definition card resets the tagline's nowrap so explanations wrap inside
  the card (overflow-wrap: anywhere) instead of overflowing on one line.
- Scans try quarter-turn orientations (sideways camera mounts read as flipped
  garbage at ~40 mean confidence; upright reads ~90). The first candidate
  whose mean word confidence passes wins; the winner is remembered for the
  session. Boxes map back to camera pixels.
- shared/languages.mjs is the one source for the explain languages
  (English, German, Japanese, Spanish): the client picker and the server
  validator both import it, so they cannot drift.
- Demo mode: one bundled English sample page image (public/demo/english.png)
  goes through the same OCR and pointing, with the mouse as the fingertip; no
  camera permission is requested. It is the default; the mode choice and
  language persist in localStorage. Switching language changes only the
  explanation (card + speech when a voice exists), never the page or which
  words can be pointed at. In dev, /api proxies to localhost:3000.

## Real-time rules (React)
- Per-frame work must NOT go through React state: fingertip position,
  hover outline, dwell ring, word-box highlighting, video/canvas drawing.
  The controller drives these imperatively on the overlay canvas.
- React owns only the shell: layout, buttons (scan, camera/demo, mouse),
  language picker, status messages, definition card (event-driven, not per-frame).
- Never remount the video element or overlay canvas; the stage mounts once
  and only attribute toggles are allowed on it.
- Camera stream and the finger tracker start on first camera open; Tesseract
  starts on the first Scan. The controller stops streams, loops and listeners
  on detach.
- No StrictMode: double-mounting remounts the stage DOM and tears down
  the singleton camera/ML/OCR stack for no benefit — the per-frame path
  never passes through React. controller attach/detach stay idempotent
  anyway, so this can be revisited if React ever owns more state.

## Interaction rules
- Select the word whose horizontal span contains fingertip x and whose bottom
  edge is nearest above the fingertip, within a small tolerance and a maximum
  distance.
- Hover: outline only (in prototype/camera mode every scanned word box shows
  for 3 s after a Scan, then only that single active box is drawn; demo mode
  keeps all scanned word boxes). Commit: 500 ms dwell (configurable 400-900) at low
  speed, then fill and speak. Once a word is committed, gently gliding to
  another word on the same line commits at about 200 ms (configurable); fast
  movement, a different line, about 0.6 s with no word, hand loss or a new
  scan restores the full dwell.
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
- Syllable breakdown: for difficult words (3+ syllables, or 2 syllables and
  8+ letters) the explanation card shows a local syllable split (e.g.
  but · ter · flies) above the definition or status in every card phase
  (loading, ok, error), visual only and never spoken. Splitting is pure core
  logic (src/core/syllables.ts): English spelling rules plus a small exception
  table; the card also carries a screen-reader-only "Syllables: …" line.
  Thresholds live in config.syllables.
- Hand leaves: clear highlight, let the current word finish, cancel pending requests.
- Line read: a steady left-to-right sweep underneath one line reads the whole
  line aloud from its first word to its last. It must cover at least
  max(2 median word heights, half the line's width) within ~1.8 s while
  staying in the band just below the line (~0.8 median heights max vertical
  drift); leftward sweeps and reversals never trigger. Each word on the line
  is outlined and the word being spoken is filled. Lifting the hand lets the
  line finish; another qualifying sweep on a different line replaces it; a
  new Scan, mode switch or detach stops it. While a line is being read,
  single-word commits and definitions are suppressed and any explanation card
  is cleared; when it finishes, pointing restarts fresh. A line that fired
  re-arms only after leaving its band for ~0.35 s or on hand loss.
- In camera mode the fingertip always drives pointing, whatever the Mouse
  toggle says. With Mouse on, the mouse is a fallback fingertip only while no
  finger is present; mouse movement is ignored while a fingertip is visible.
- Every camera Scan runs the pre-scan stillness check, Mouse toggle or not,
  because the scanned frame is the finger tracker's reference.
- Any word in any order. No reading cursor.
- Reading words aloud must keep working with no server and no connection.
- Keyboard: Space triggers Scan unless a control has focus; M toggles the
  mouse-as-fingertip fallback in camera mode (no-op in demo mode), and both
  are ignored while typing or while a language/camera picker menu is open.

## Deploy
- render.yaml: Node web service, `npm ci && npm run build`, `npm start`.
  The server listens on process.env.PORT and serves dist/ (Vite's output
  path is unchanged by the React plugin).
  GROQ_API_KEY is a dashboard-prompted env var (sync: false).

## Working rules
- Build only the stage I ask for, then stop.
- Check installed packages' type definitions instead of relying on memory.
- All tunable numbers live in one config file (src/core/config.ts); the
  server's own tunables sit at the top of server/index.js.
