import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

// Isolated Vite root for the intro animation only. The app's own
// vite.config.ts is never used by this entry and stays untouched.
export default defineConfig({
  plugins: [react()]
});
