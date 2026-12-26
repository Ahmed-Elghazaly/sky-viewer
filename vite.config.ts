/// <reference types="vitest/config" />
import basicSsl from '@vitejs/plugin-basic-ssl';
import { defineConfig } from 'vite';

export default defineConfig(({ mode }) => ({
  // Relative base so the same build works at a domain root, under a GitHub
  // Pages sub-path, or inside a sandboxed preview frame.
  base: './',
  // Device orientation and geolocation only work in a secure context, so the
  // "phone" mode serves the dev server over self-signed HTTPS on the LAN.
  plugins: mode === 'phone' ? [basicSsl()] : [],
  build: {
    target: 'es2022',
    sourcemap: mode !== 'demo',
    chunkSizeWarningLimit: 700,
  },
  test: {
    environment: 'node',
    include: ['tests/**/*.test.ts'],
    coverage: {
      provider: 'v8',
      include: ['src/**/*.ts'],
      // DOM- and canvas-heavy modules are covered by the Playwright suite in e2e/.
      exclude: ['src/main.ts', 'src/app/App.ts', 'src/ui/**', 'src/render/SkyRenderer.ts', 'src/vendor/**'],
    },
  },
}));
