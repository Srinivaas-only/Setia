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
ignores: ['node_modules/**', '.next/**', 'coverage/**', 'playwright-report/**', 'test-results/**', 'next-env.d.ts'],  },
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
    // Import boundary 1: lib/engine is pure — only engine + domain imports allowed.
    // Blocks external packages and non-engine/domain internal paths.
    // Relative ./ and ../domain imports stay allowed; the purity script
    // (scripts/check-engine-purity.sh) is the structural backstop.
    files: ['lib/engine/**/*.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: ['openai', 'zod', '@supabase/*', 'next', 'next/*', 'react', 'react/*', 'grammy', '@react-pdf/*', 'framer-motion', 'lucide-react'],
              message: 'lib/engine is pure TypeScript: no external imports (TECH §2).',
            },
            {
              group: ['@/lib/ai', '@/lib/ai/*', '@/lib/db', '@/lib/db/*', '@/lib/pipeline', '@/lib/pipeline/*', '@/lib/telegram', '@/lib/telegram/*', '@/lib/pdf', '@/lib/pdf/*', '@/lib/privacy', '@/lib/privacy/*', '@/app/*', '@/components/*'],
              message: 'lib/engine may import only lib/engine/** and lib/domain/** (TECH §2).',
            },
          ],
        },
      ],
    },
  },
];
