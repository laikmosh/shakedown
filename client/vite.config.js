import { svelte } from '@sveltejs/vite-plugin-svelte';
import { defineConfig } from 'vite';

/**
 * Dev server proxy target — a running Shakedown server. Defaults to a local
 * one (`shakedown --sim` in another terminal is enough); point it elsewhere
 * with SHAKEDOWN_SERVER=host:port when the server runs on another machine.
 */
const target = process.env.SHAKEDOWN_SERVER ?? process.env.GT7_SERVER ?? 'localhost:8091';

export default defineConfig({
  plugins: [svelte()],
  // Relative asset URLs so the built client works from any mount point.
  base: './',
  server: {
    // Listen on the LAN so the phone can load the dev server directly.
    host: true,
    proxy: {
      // Same-origin API in dev, exactly as in the built app.
      '/ws': { target: `ws://${target}`, ws: true },
      '/health': { target: `http://${target}` },
      '/config': { target: `http://${target}` },
      '/tuning': { target: `http://${target}` },
      '/api': { target: `http://${target}` },
    },
  },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
  },
});
