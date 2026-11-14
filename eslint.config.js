import js from '@eslint/js';
import tseslint from 'typescript-eslint';

export default tseslint.config(
  { ignores: ['dist/**', 'node_modules/**', 'server/dist/**', 'server/node_modules/**', 'server/data/**', 'docs/**', 'test-results/**', 'playwright-report/**', 'tmp/**', 'scripts/asset-scenes.js', 'scripts/asset-measure.js', 'scripts/readme-shots.js'] },
  // (scripts/asset-scenes.js, asset-measure.js and readme-shots.js are page fragments run by scripts/shot.mjs --eval-file, not modules.)
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    rules: {
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_', varsIgnorePattern: '^_' }],
      '@typescript-eslint/no-explicit-any': 'error',
      '@typescript-eslint/no-non-null-assertion': 'off',
      'no-console': ['warn', { allow: ['warn', 'error'] }],
      'prefer-const': 'error',
      eqeqeq: ['error', 'always'],
    },
  },
  {
    files: ['scripts/**', 'tests/**', 'server/**', '*.config.*'],
    languageOptions: { globals: { process: 'readonly', console: 'readonly', URL: 'readonly', window: 'readonly', document: 'readonly' } },
    rules: { 'no-console': 'off' },
  },
  // Architecture rules, part 1 (the import graph is fully checked by scripts/check-architecture.mjs).
  {
    files: ['src/core/**'],
    rules: {
      'no-restricted-imports': ['error', { patterns: [{ group: ['@features/*', '**/features/**'], message: 'core/ never imports from features/.' }] }],
    },
  },
  {
    files: ['src/**/sim/**'],
    rules: {
      'no-restricted-imports': ['error', { patterns: [{ group: ['three', 'three/*'], message: 'Simulation code never imports Three.js.' }] }],
      'no-restricted-globals': ['error', 'document', 'window', 'localStorage', 'indexedDB'],
    },
  },
);
