# HearHere

A browser-based finger reader. A student points at a word on a printed page;
the word is highlighted and spoken. Holding still longer gives a simple
definition or a translation. For low-vision, dyslexic and second-language readers.

## Stack
- Vite + TypeScript, no UI framework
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
  state) holds all logic. src/ui only renders state and sends user actions.
  core never touches the DOM for presentation. The UI will be fully
  redesigned later without changing core.
- One typed state store: idle, live, scanning, ready, hovering, committing,
  speaking, defining, error.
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
  The server listens on process.env.PORT and serves dist/.
  GROQ_API_KEY is a dashboard-prompted env var (sync: false).

## Working rules
- Build only the stage I ask for, then stop.
- Check installed packages' type definitions instead of relying on memory.
- All tunable numbers live in one config file (src/core/config.ts); the
  server's own tunables sit at the top of server/index.js.
