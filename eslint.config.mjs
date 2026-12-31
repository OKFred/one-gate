import ts from 'typescript-eslint';
export default [
  {
    ignores: [
      'dist/**',
      '**/node_modules/**',
      '**/.wrangler/**',
      '**/dist/**',
      'packages/contracts/src/generated/**',
      'playwright-report/**',
      'test-results/**',
    ],
  },
  ...ts.configs.recommended,
  {
    files: ['**/*.{ts,tsx,mjs}'],
    rules: {
      '@typescript-eslint/no-explicit-any': 'error',
      '@typescript-eslint/no-unused-vars': [
        'error',
        { argsIgnorePattern: '^_', caughtErrorsIgnorePattern: '^_' },
      ],
    },
  },
];
