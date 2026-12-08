import { resolve } from 'node:path';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// The capture page on its own (`npm run capture:build`), as a static site that runs in any
// browser: the pen spike now, the corpus recorder later. The app's build (`vite.config.ts`) does
// not include it.
export default defineConfig({
  base: './',
  plugins: [react()],
  // The app's fonts are not needed here.
  publicDir: false,
  build: {
    outDir: 'dist-capture',
    emptyOutDir: true,
    rollupOptions: { input: resolve(__dirname, 'capture.html') },
  },
});
