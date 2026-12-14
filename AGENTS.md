# HearHere

A browser-based finger reader. A student points at a word on a printed page;
the word is highlighted and spoken. Holding still longer gives a simple
definition or a translation. For low-vision, dyslexic and second-language readers.

## Stack
- Vite + TypeScript, no UI framework
- Tesseract.js (latest), English only
- MediaPipe Hand Landmarker (@mediapipe/tasks-vision), not the legacy Hands package
- Web speechSynthesis
- Later: Groq (openai/gpt-oss-20b) through a small server proxy. The API key
  must never reach browser code.

## Architecture
- Capture once, then point. No continuous OCR.
- src/core (camera, ocr, tracking, pointing, speech, state) holds all logic.
  src/ui only renders state and sends user actions. core never touches the DOM
  for presentation. The UI will be fully redesigned later without changing core.
- One typed state store: idle, live, scanning, ready, hovering, committing,
  speaking, defining, error.
- All coordinates are in camera-image pixels. Never mirror the video.

## Interaction rules (for later stages)
- Select the word whose horizontal span contains fingertip x and whose bottom
  edge is nearest above the fingertip, within a small tolerance and a maximum
  distance.
- Hover: outline only. Commit: 500 ms dwell (configurable 400-900) at low
  speed, then fill and speak.
- No commit while the raw fingertip speed is above about 150 px/s (configurable).
- Smooth the displayed fingertip; measure speed on the raw signal.
- Still for 1.5-2 s: definition or translation (Tamil, Hindi, Spanish,
  simple English). Send the word's whole line as context.
- Hand leaves: clear highlight, let the current word finish, cancel pending requests.
- Any word in any order. No reading cursor.

## Working rules
- Build only the stage I ask for, then stop.
- Check installed packages' type definitions instead of relying on memory.
- All tunable numbers live in one config file.
