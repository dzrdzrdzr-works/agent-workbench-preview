import js from '@eslint/js';
import ts from 'typescript-eslint';
export default [
  {
    ignores: [
      'dist/**',
      'release/**',
      '.local/**',
      'test-results/**',
      'playwright-report/**',
      'node_modules/**',
    ],
  },
  ...ts.configs.recommended.map((c) => ({ ...c, files: ['**/*.ts', '**/*.tsx'] })),
  {
    files: ['**/*.ts', '**/*.tsx'],
    rules: {
      '@typescript-eslint/no-explicit-any': 'off',
      '@typescript-eslint/no-unused-vars': [
        'error',
        { argsIgnorePattern: '^_', varsIgnorePattern: '^_' },
      ],
    },
  },
  { files: ['**/*.mjs', '**/*.cjs'], rules: { ...js.configs.recommended.rules, 'no-undef': 'off' } },
];
