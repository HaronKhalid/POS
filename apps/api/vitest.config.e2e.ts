import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: { tsconfigPaths: true },
  test: {
    globals: true,
    root: './',
    include: ['**/*.e2e-spec.ts'],
    // Each file boots the app on a fresh, migrated database; shops are set up in beforeAll.
    hookTimeout: 60_000,
    testTimeout: 30_000,
  },
});
