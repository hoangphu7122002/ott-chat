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
  server: {
    port: 5173,
  },
});
