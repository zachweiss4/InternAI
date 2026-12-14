// Offline search-quality evaluation (not part of `pnpm test`).
// Run: pnpm eval:search  — replays a captured snapshot of real listings through
// the current filtering/ranking code and writes tests/eval/latest-report.md.
import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    globals: false,
    include: ['tests/eval/**/*.eval.ts'],
    testTimeout: 120_000,
  },
  resolve: {
    alias: {
      '@': new URL('./src', import.meta.url).pathname,
    },
  },
});
