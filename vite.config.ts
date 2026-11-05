import { resolve } from 'node:path';
import { defineConfig } from 'vite';

export default defineConfig({
  // Port 5173 is often taken by other projects on this machine; fail loudly
  // instead of silently moving to another port.
  server: { port: 5181, strictPort: true },
  build: {
    rollupOptions: {
      input: {
        main: resolve(__dirname, 'index.html'),
        swim: resolve(__dirname, 'swim.html'),
        grow: resolve(__dirname, 'grow.html'),
        prototype: resolve(__dirname, 'prototype.html'),
        biots: resolve(__dirname, 'biots.html'),
        forage: resolve(__dirname, 'forage.html'),
      },
    },
  },
});
