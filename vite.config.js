import { defineConfig } from 'vite';

// Vite config (shared file — edit rarely, log changes in COORDINATION.md Changelog).
export default defineConfig({
  base: './',
  server: {
    host: '127.0.0.1',
    port: 5173,
    strictPort: false,
    open: false
  },
  build: {
    target: 'es2022',
    sourcemap: false,
    chunkSizeWarningLimit: 1600
  }
});
