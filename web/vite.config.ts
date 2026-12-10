import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { loadEnv, type Plugin } from 'vite';
import { defineConfig } from 'vitest/config';

/**
 * PRD-12 FR-1, dev server only: writes TESTGRID_UI_TOKEN (from the repo's .env or the shell) into
 * the page, as nginx does in the image. `vite build` never runs it, so no token reaches the bundle.
 */
function devToken(): Plugin {
  return {
    name: 'testgrid-dev-token',
    apply: 'serve',
    transformIndexHtml(html) {
      const token = loadEnv('development', '..', 'TESTGRID_').TESTGRID_UI_TOKEN ?? '';
      const safe = /^[A-Za-z0-9._~-]*$/.test(token) ? token : '';
      return html.replace(
        '<meta name="testgrid-api-token" content="" />',
        `<meta name="testgrid-api-token" content="${safe}" />`,
      );
    },
  };
}

export default defineConfig(({ mode }) => ({
  plugins: [react(), tailwindcss(), devToken()],
  // PRD-12 FR-8: `vite build --mode demo` (web/.env.demo sets VITE_TESTGRID_DEMO=1) builds the
  // static read-only demo into dist-demo with relative paths, for any static host.
  ...(mode === 'demo' ? { base: './', build: { outDir: 'dist-demo', emptyOutDir: true } } : {}),
  server: {
    host: '127.0.0.1',
    port: 5173,
    // Same-origin API in dev, like the nginx proxy in the image; no CORS needed.
    proxy: { '/api': { target: 'http://127.0.0.1:8080', changeOrigin: false } },
  },
  test: {
    environment: 'jsdom',
    include: ['src/**/*.test.{ts,tsx}'],
    setupFiles: ['src/test/setup.ts'],
    restoreMocks: true,
  },
}));
