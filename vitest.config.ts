import { defineConfig } from 'vitest/config';
import path from 'path';

const STANDARDS_SCANS = 'src/__tests__/standards/**/*.test.ts';
const API_TESTS = 'functions/__tests__/**/*.test.ts';

export default defineConfig({
  resolve: {
    alias: {
      '@squircle-js/react': '@squircle-js/react/dist/index.mjs',
    },
  },
  test: {
    globals: true,
    environment: 'jsdom',
    fileParallelism: false,
    teardownTimeout: 1000,
    testTimeout: 20000,
    exclude: ['**/node_modules/**', '**/dist/**', '**/*.spec.ts'],
    setupFiles: [path.resolve(import.meta.dirname, 'vitest.setup.ts')],
    projects: [
      {
        extends: true,
        test: {
          name: 'unit',
          include: ['src/__tests__/**/*.test.{ts,tsx}'],
          exclude: ['**/node_modules/**', '**/dist/**', '**/*.spec.ts', STANDARDS_SCANS],
        },
      },
      {
        extends: true,
        test: {
          name: 'api',
          include: [API_TESTS],
          environment: 'node',
          setupFiles: [],
        },
      },
      {
        extends: true,
        test: {
          name: 'standards',
          include: [STANDARDS_SCANS],
          environment: 'node',
          isolate: false,
        },
      },
    ],
  },
});
