import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

// HearHere — browser finger reader. The shell is React; per-frame work
// (overlay canvas, tracking) stays imperative outside React. The explain
// API lives in the small Express service (server/); in dev, /api
// forwards there so demo mode works locally.
export default defineConfig({
  plugins: [react()],
  build: { target: 'es2023' },
  server: { proxy: { '/api': 'http://localhost:3000' } },
});
