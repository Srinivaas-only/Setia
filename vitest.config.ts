import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import path from 'node:path';

export default defineConfig({
  plugins: [react()],
  test: {
    environment: 'node',
    include: ['lib/**/*.test.ts', 'lib/**/*.test.tsx', 'tests/**/*.test.ts'],
    exclude: ['tests/e2e/**', 'node_modules/**'],
    coverage: {
      provider: 'v8',
      include: ['lib/engine/**'],
      // types.ts is types-only (no executable code); index.ts is re-exports only. Both are coverage noise.
      exclude: ['lib/engine/__tests__/**', 'lib/engine/index.ts', 'lib/engine/types.ts', 'lib/engine/version.ts'],
      thresholds: {
        'lib/engine/**': {
          lines: 100,
          functions: 100,
          branches: 100,
          statements: 100,
        },
      },
    },
  },
  resolve: {
    alias: {
      '@': path.resolve(__dirname, '.'),
    },
  },
});
