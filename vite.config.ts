import { defineConfig } from 'vite';

// HearHere — browser finger reader. The client is plain Vite +
// TypeScript; the explain API lives in the small Express service
// (server/). In dev, /api forwards there so demo mode works locally.
export default defineConfig({
  build: { target: 'es2023' },
  server: { proxy: { '/api': 'http://localhost:3000' } },
});
