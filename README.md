# HearHere

**Point at a word. Hear it. Hold still to understand it.**

HearHere is a browser-based finger reader for printed pages. It turns a webcam into a reading aid: point at a word in a book, worksheet or handout and HearHere highlights it and reads it aloud. Hold your fingertip still a little longer and a short explanation or translation appears in a card beside the line, and is spoken too when the browser has a voice for that language.

It is made for low-vision readers, dyslexic readers and second-language learners. No braille, no special hardware, no install: just a browser, a page, and a camera (or the bundled demo).

![HearHere showing a scanned demo page with word outlines, the Scan result and the control panel](screenshots/hearhere.jpg)

## Try it in demo mode

HearHere opens on a bundled English sample page, so the full interaction works without sharing a camera:

1. Click **Scan** (or press <kbd>Space</kbd>). The page is read once and every recognised word gets a thin outline.
2. Move the cursor over a word. The word under the cursor is outlined and a dwell ring starts to fill.
3. Hold still for half a second. The word fills in and is read aloud.
4. Keep the cursor resting on the word. After about 1.8 seconds in total, a short definition appears in a card beside the word.
5. Choose another **Language**. The page and its word outlines stay put; the explanation is looked up again in the new language while you are resting on the word.

The **Mouse** row is always on and locked in demo mode, because the cursor is the fingertip.

## Using the camera

Turn the **Camera** row on. HearHere asks for the highest-resolution stream the camera will provide and starts finger tracking. If more than one camera is attached (for example a laptop camera plus DroidCam), the row becomes a picker so you can choose the device. The **Demo** pill on the capture frame turns the sample page on or off.

1. Hold the printed page inside the frame and keep your hand out of view.
2. Click **Scan** (or press <kbd>Space</kbd>) and keep the camera and page still until the scan finishes. A scan takes a single full-resolution frame; HearHere never runs continuous OCR.
3. Point with your index fingertip. Move slowly, then hold on the word you want. In prototype (camera) mode right after Scan every recognised word is boxed for three seconds; then the boxes fade away and only the word under your fingertip gets a box, leaving the rest of the page clean. Demo mode still keeps every recognised word outlined after Scan.
4. For the explanation, rest the fingertip on the word without moving it.

Handy toggles:

- **Mouse** (or <kbd>M</kbd>) turns on the mouse fallback in camera mode: the cursor acts as the fingertip only when no finger is detected. Your finger is always tracked regardless of this toggle. It is a no-op in demo mode and off by default.
- **Demo** keeps the camera off and shows the sample page.
- **Camera** turns the webcam on; switching it off stops the stream and shows the camera-off placeholder instead.
- <kbd>Space</kbd> triggers Scan unless a button, select, input or other control has focus. Both shortcuts are ignored while typing or while a language/camera menu is open.

The input mode (demo, camera or off), language and mouse-as-fingertip choice are remembered across reloads in `localStorage`.

## What happens when you point

| Step | What HearHere does |
| --- | --- |
| Hover | Outlines the word and draws a dwell ring at the fingertip. In prototype (camera) mode every scanned word is boxed for three seconds after Scan, then only the hovered word is boxed; demo mode keeps every scanned word outlined. |
| Commit | After **500 ms** of low-speed dwell, fills the word and speaks it. A committed word is not repeated until the fingertip leaves it and returns. |
| Glide | Once a word is committed, gently sliding to another word on the same line commits in **200 ms**. Fast movement, a different line, about 0.6 s without any word, hand loss or a new scan restores the full dwell. |
| Line sweep | Sweep the fingertip (or the mouse) left to right underneath a line to read the whole line aloud from its first word to its last. The sweep must cover at least **half the line's width** (and two median word heights) within about **1.8 s**, staying under the same line; leftward sweeps and reversals never trigger. Each word on the line is outlined and the word being spoken is filled. Lifting the hand lets the line finish; another sweep on a different line replaces it, and a new Scan or mode switch stops it. |
| Speed gate | No commit while the raw fingertip speed is above about **150 px/s** (defined at a 1280-px frame width and scaled to the actual resolution). The displayed fingertip is smoothed; speed is always measured on the raw signal. |
| Define | After a commit, holding the fingertip still for **1.8 s** from the start of the dwell (every sample within half a median word height of the window's mean) asks for an explanation. That happens once per engagement with a word. |
| Syllable breakdown | For a difficult word — **3 or more syllables**, or **2 syllables and 8+ letters** — the card shows the word split into syllables (e.g. `but · ter · flies`) above the definition or status message. The split is computed locally, so it also appears while the definition loads or when the lookup fails. |
| Hand leaves | Clears the highlight and rings, lets the current spoken word finish, and cancels any pending explanation request. |

Word selection uses the fingertip's horizontal position and the nearest word bottom edge above it, with a small tolerance and hysteresis so the highlight does not flicker between neighbours. Only one hand is tracked.

While a swept line is being read, single-word commits and explanation requests pause and any explanation card is cleared. When the line finishes, normal pointing restarts fresh. A line that has just been read only re-arms after the fingertip leaves its area for about 0.35 s or the hand lifts, so one stroke reads the line once.

## Speech and explanations

**Reading words aloud** uses the browser's Web Speech API with an on-device English voice when available. Surrounding punctuation is stripped before speaking. A swept line is read word by word in left-to-right order with the same local voice, highlighting each word as it is spoken. This part is local: it needs no server, no network request to HearHere and no Groq key.

**Explanations** are requested only when you hold still on a committed word. The browser sends the word, its whole line (for context) and the language id to `POST /api/explain`. The Express service builds the prompt, calls Groq's `openai/gpt-oss-20b` with reasoning kept out of the answer, and returns plain text. Successful answers are cached in the browser per language and word, so returning to a word in the same language is instant and costs nothing. Switching language while an explanation is showing looks it up again right away.

Supported explanation languages:

| Language | `id` | Speech |
| --- | --- | --- |
| English | `simple` | `en` voice |
| German | `german` | `de` voice |
| Japanese | `japanese` | `ja` voice |
| Spanish | `spanish` | `es` voice |

The language list lives in [`shared/languages.mjs`](shared/languages.mjs), imported by both the picker and the server validator so they cannot drift apart. If the browser has no voice for a language, the explanation is still shown as text, just not spoken.

Without the service or a configured key, words still read aloud normally. The card reports the problem instead of showing an explanation. Any in-flight request is cancelled when the fingertip leaves the word, moves to another word, or a new scan starts. The card is placed near the word without covering the word or its line.

For difficult words the card also shows a syllable breakdown, such as `but · ter · flies`. It comes from a small local English splitter (letter-pattern rules plus common exceptions), so it appears instantly and works offline; it is visual only and does not change what is spoken. A word qualifies when it has 3 or more syllables, or 2 syllables and at least 8 letters.

## How it works

### Capture and OCR

- One Tesseract.js worker for the session, created lazily on the first Scan, English only (`eng`), automatic page segmentation, grayscale with a mild contrast stretch.
- A scan grabs a single frame at full camera resolution, tries quarter-turn orientations, and keeps the first read whose mean word confidence reaches the threshold (or the best result if none does). The winning orientation is remembered for the session and tried first next time. Words below the minimum confidence are dropped.
- Word boxes are mapped back to camera-image coordinates. All coordinates in the app are camera-image pixels, and the video is never mirrored.
- Before taking a frame — and again right before OCR — a camera Scan checks that two frames about a quarter of a second apart match. A hand in view or a moving page pauses the scan with a message, so keep your hand out of frame and the page still until the scan finishes.

### Finger tracking

- HearHere keeps the scanned page (downscaled to 480 px wide) as a reference image. Each new camera frame is compared with it: a hand differs in colour and brightness, so the topmost point of the hand blob becomes the fingertip.
- Tracking runs in a dedicated Web Worker, so the per-frame pixel work stays off the main thread. For each new video frame the main thread posts one downscaled bitmap to the worker (at most one frame in flight; frames are dropped while the worker is busy) and receives the fingertip back in camera-image pixels.
- If too much of the frame differs from the scanned page (the page moved or the light changed), tracking reports the view as unstable and pointing waits until the view is stable again.
- Because the scanned frame is the reference, keep the page and camera still after Scan. The tracker starts lazily on the first camera open and is terminated when the app detaches. It tracks one hand and uses the topmost point of the hand as the fingertip.

### Overlay and rendering

- The video, demo image and overlay canvas mount once and are never re-created. Per-frame work, including the smoothed fingertip, hover outline, dwell ring, word fills and card placement, is drawn imperatively on the canvas and never goes through React state.
- React owns only the shell: layout, buttons, the language and camera pickers, status messages, the definition card and the scan loader.
- The animated background renders at a capped pixel budget so the shader stays cheap on large and high-DPI screens.

### Architecture

```
React shell (src/ui/*.tsx)
  reads the state store, calls controller actions
        │
        ▼
Controller (src/ui/controller.ts)
  owns the camera stream, OCR worker, finger tracking, pointing machine,
  speech, explanation requests, demo mode and keyboard shortcuts
        │
        ├──◄ src/core/* — framework-free logic:
        │      camera, ocr, orientation, finger-tracking worker, pointing,
        │      speech, explain, state store, types, config
        │
        └──► POST /api/explain → Express (server/index.js) → Groq
```

- `src/core` never imports React or anything from `src/ui`.
- One typed state store holds the app state (`idle`, `live`, `scanning`, `ready`, `hovering`, `committing`, `speaking`, `defining`, `error`); React reads it with `useSyncExternalStore`.
- The controller is the only bridge between the core and React and imports no React itself.
- All tunable numbers for the client live in [`src/core/config.ts`](src/core/config.ts); the service's tunables are at the top of [`server/index.js`](server/index.js).

## Run it locally

Requirements: Node.js 24, npm, and a current Chromium-based desktop browser (Chrome or Edge recommended). A webcam is optional; demo mode works without one.

```powershell
npm ci
Copy-Item .env.example .env
```

Put a Groq key from <https://console.groq.com/keys> into `.env` as `GROQ_API_KEY=...`. The file is gitignored; `.env.example` documents the variable.

Start the explanation service (it reads the key from the environment):

```powershell
node --env-file=.env server/index.js
```

Or, if the variable is already exported in your shell, use `npm start`.

In a second terminal, start Vite:

```powershell
npm run dev
```

Open <http://localhost:5173>. Vite proxies `/api` to the service on port 3000.

To run the production-style single service instead:

```powershell
npm run build
node --env-file=.env server/index.js
```

Open <http://localhost:3000>; Express serves `dist/` and the API from the same origin. Camera access requires either `localhost` or HTTPS.

Demo mode needs no key and no service, apart from the explanation card. Tesseract's engine and English model are fetched from a CDN on the first Scan and then browser-cached, so the first scan needs a connection even though word reading itself never calls the backend.

### Environment variables

| Variable | Where | Purpose |
| --- | --- | --- |
| `GROQ_API_KEY` | Local shell/`.env`, Render dashboard | Server-only key for Groq. Never sent to the browser or logged. Without it, `/api/explain` returns `503 not-configured`. |
| `PORT` | Optional | Service port; defaults to `3000`. Render sets it automatically. |

### Tests and checks

```powershell
npm test            # Vitest unit tests for pointing, orientation, explain and speech logic
npx tsc --noEmit    # type check
npm run build       # production build
```

## API

`POST /api/explain`

Request body:

```json
{ "word": "migrate", "line": "They leave the cold north and migrate thousands of kilometres...", "language": "simple" }
```

Response on success: `{ "text": "..." }`.

The service validates the language against the shared list, limits the word to 40 characters and the line to 300 characters, and rate-limits to 10 requests per minute per client IP and 10 per minute across the whole service (matching Groq's free-tier limit for the model). Upstream rate limiting is reported as `rate-limited` with a `Retry-After` hint. The upstream Groq call is aborted after 10 seconds; the browser request times out after 12 seconds and is cancelled as soon as the word is no longer being held. Error bodies use short codes such as `bad-word`, `bad-line`, `bad-language`, `bad-json`, `too-large`, `rate-limited`, `not-configured`, `upstream-timeout` and `upstream`.

`GET /api/languages` returns the shared language list.

## Deploy

[`render.yaml`](render.yaml) describes a free Render web service:

- Build: `npm ci && npm run build`
- Start: `npm start`
- Health check: `/`
- `GROQ_API_KEY` is prompted in the Render dashboard (`sync: false`) and never stored in the repository
- Node 24

The server binds `process.env.PORT` and trusts Render's proxy so rate limiting sees real client IPs.

## Limitations and browser notes

- **English OCR only.** The scan reads English printed text. The demo page is a fixed English sample and the language picker never changes the page or which words can be pointed at.
- **One page, one scan.** A scan is a snapshot. If the page, camera or hand moves, or a new page is placed, scan again. Keep the page filling the frame, well lit and reasonably flat for the best read.
- **Index fingertip, one hand.** Pointing works best with slow, deliberate movement; fast sweeps are intentionally blocked from committing words.
- **Explanations need the network.** They require the Express service, a reachable Groq API and a valid key. Errors are shown in the card; word reading is unaffected.
- **Voices depend on the device.** Explanation speech only happens when the browser/OS provides a voice for that language. Otherwise the explanation stays text-only.
- **Desktop browser target.** Use a desktop or laptop browser with a webcam. Phones and tablets are not a target, and camera access requires `localhost` or HTTPS.
- **Session cache only.** Explanation cache and the learned page orientation live in memory for the page session and reset on reload.
- **Syllable splits are rule-based.** Difficult words are split with English spelling rules and a small exception list rather than a pronunciation dictionary, so a rare irregular word can split imperfectly.

## Project layout

```
src/
  core/        Framework-free logic: camera, OCR, orientation, pointing,
               tracking worker, speech, explain, state store, types, config
  ui/          React shell, controller, canvas overlay, vendored React Bits components
server/        Express service: rate limiting, /api/explain, static dist/
shared/        languages.mjs — single source for explanation languages
public/        Demo page and lanyard badge art
screenshots/   Images used in this README
```

The UI uses a small set of vendored React Bits components (FaultyTerminal, WarpText, FoldText, ShinyText, BlurText, GlideSelect, SpecularButton, Lanyard, Magnet and LatticeLoader) in `src/ui`; their original sources and configs are kept in `reactbits/`.

## Credits

Built with [Tesseract.js](https://github.com/naptha/tesseract.js), [Groq](https://groq.com/), React, Vite and TypeScript.
