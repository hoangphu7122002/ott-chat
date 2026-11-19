import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import tsconfigPaths from 'vite-tsconfig-paths';

// Port 5173 is the redirect target supabase/config.toml already allows.
export default defineConfig({
  // Reads the @aliases from tsconfig.base.json, so there is one definition of
  // them rather than one per tool. tsc, vitest and dependency-cruiser already
  // read that file; without this plugin Vite was the only one that did not, and
  // typecheck stayed green while `pnpm dev` could not resolve a single import.
  plugins: [react(), tailwindcss(), tsconfigPaths()],
  build: {
    rollupOptions: {
      output: {
        // Route pages are split by dynamic `import()` in routes/router.tsx; this
        // only separates the three vendor groups every load needs. Their file
        // hashes change when a dependency does, not on every app deploy, so a
        // returning visitor re-downloads the app chunk and keeps these cached.
        // (There is no chart library: the statistics page draws its own SVG.)
        manualChunks(id: string) {
          if (!id.includes('node_modules')) return undefined;
          if (/node_modules\/(?:\.pnpm\/[^/]+\/node_modules\/)?(react|react-dom|scheduler)\//.test(id)) {
            return 'vendor-react';
          }
          if (/node_modules\/(?:\.pnpm\/[^/]+\/node_modules\/)?@tanstack\//.test(id))
            return 'vendor-tanstack';
          if (/node_modules\/(?:\.pnpm\/[^/]+\/node_modules\/)?@supabase\//.test(id))
            return 'vendor-supabase';
          return undefined;
        },
      },
    },
  },
  server: {
    port: Number(process.env['VITE_PORT'] ?? 5173),
    // D-96 says the web build calls the relative `/api/v1` — same origin, no CORS.
    // In production CloudFront makes that true. On a laptop the API is a separate
    // process on :3000, so without this proxy every call 404s against Vite and the
    // "same origin" the design depends on is only true once deployed.
    proxy: {
      // The target is an env var, defaulting to the usual port, so a second
      // checkout can run its own API on its own port without editing this file
      // — which is what isolating parallel work on one machine requires.
      '/api': {
        target: process.env['VITE_API_TARGET'] ?? 'http://127.0.0.1:3000',
        changeOrigin: true,
      },
      // The chat socket (`resolveWsUrl` defaults to `/ws`). The dev server answers it unless started with `DEV_WS=0`
      // answers it (tools/dev-server/dev-socket.ts); without that the upgrade is refused, which
      // is what a laptop with no socket has always seen.
      '/ws': {
        target: process.env['VITE_API_TARGET'] ?? 'http://127.0.0.1:3000',
        ws: true,
        changeOrigin: true,
      },
    },
  },
});
