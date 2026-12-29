import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    // The git tests start git dozens of times, which takes seconds on Windows.
    testTimeout: 30_000,
    hookTimeout: 30_000,
  },
});
