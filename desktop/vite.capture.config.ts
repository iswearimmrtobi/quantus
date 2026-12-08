import { resolve } from 'node:path';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// The capture page on its own (`npm run capture:build`), as a static site that runs in any
// browser: the corpus recorder and the pen spike. The app's build (`vite.config.ts`) does
// not include it.
export default defineConfig({
  base: './',
  plugins: [react()],
  // The app's fonts are not needed here.
  publicDir: false,
  build: {
    outDir: 'dist-capture',
    emptyOutDir: true,
    // The circuit pictures bring the editor's kit along; one file is fine for a tool.
    chunkSizeWarningLimit: 1500,
    rollupOptions: { input: resolve(__dirname, 'capture.html') },
  },
});
