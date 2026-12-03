import { defineConfig } from 'vitest/config';

// Runs the comparison with a real MUI X Data Grid Premium, by hand only: not part of `pnpm test`.
export default defineConfig({
  test: { environment: 'happy-dom', include: ['compat/*.compare.ts'], testTimeout: 30_000 },
});
