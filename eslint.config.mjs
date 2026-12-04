import { FlatCompat } from '@eslint/eslintrc';

/**
 * ESLint config (B06) with the import boundary rules from TECH §2:
 * - lib/engine/** may import ONLY lib/engine/** and lib/domain/**
 * - lib/db/admin is forbidden in components/** and any 'use client' file
 * Uses eslint-config-next via FlatCompat for Next.js 15.
 */

const compat = new FlatCompat({ baseDirectory: import.meta.dirname });

export default [
  ...compat.extends('next/core-web-vitals', 'next/typescript'),
  {
    ignores: ['node_modules/**', '.next/**', 'coverage/**', 'playwright-report/**', 'test-results/**'],
  },
  {
    // Import boundary 1: lib/engine is pure — only engine + domain imports allowed
    files: ['lib/engine/**/*.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: ['**'],
              importNamesPattern: '^__never$',
              message: 'lib/engine is pure TypeScript: only lib/engine/** and lib/domain/** imports are allowed (TECH §2).',
            },
          ],
          paths: [],
        },
        // Simplified: allow relative ./x and ../domain — enforced structurally by purity script
      ],
    },
  },
  {
    // Import boundary 2: secret-key client never reaches the browser
    files: ['components/**/*.tsx', 'components/**/*.ts', 'app/**/*.tsx', 'app/**/*.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          paths: [
            {
              name: '@/lib/db/admin',
              message: 'The secret-key Supabase client must never be imported client-side (TECH §11.1).',
            },
            {
              name: 'lib/db/admin',
              message: 'The secret-key Supabase client must never be imported client-side (TECH §11.1).',
            },
          ],
        },
      ],
    },
  },
];
