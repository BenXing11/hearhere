import { createRoot } from 'react-dom/client';
// Self-hosted fonts: no external requests, ever.
import '@fontsource/atkinson-hyperlegible/400.css';
import '@fontsource/atkinson-hyperlegible/700.css';
import '@fontsource-variable/fraunces/opsz.css'; // optical-size axis for the welcome heading
import './ui/tokens.css';
import { App } from './ui/App';

const host = document.getElementById('app');
if (!host) throw new Error('#app is missing from index.html');

// No StrictMode on purpose: double-mounting remounts the stage DOM
// (video and overlay canvas) and tears down the singleton camera,
// MediaPipe and OCR stack on every dev reload — and the per-frame path
// never passes through React, so it would buy nothing. The controller's
// attach/detach stay balanced and idempotent regardless.
createRoot(host).render(<App />);
