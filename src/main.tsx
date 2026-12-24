import { createRoot } from 'react-dom/client';
import './ui/tokens.css';
import { App } from './ui/App';

const host = document.getElementById('app');
if (!host) throw new Error('#app is missing from index.html');

// No StrictMode on purpose: double-mounting remounts the stage DOM
// (video and overlay canvas) and tears down the singleton camera,
// finger-tracking and OCR stack on every dev reload — and the per-frame path
// never passes through React, so it would buy nothing. The controller's
// attach/detach stay balanced and idempotent regardless.
createRoot(host).render(<App />);
