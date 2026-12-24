import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    // Reuse the web app's env loader (apps/web/.env.local) so tests hit the same Supabase project.
    setupFiles: ["../../apps/web/test/load-env.ts"],
    testTimeout: 30_000,
    hookTimeout: 30_000,
  },
});
