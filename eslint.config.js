import js from '@eslint/js';
import globals from 'globals';
import reactHooks from 'eslint-plugin-react-hooks';
import tseslint from 'typescript-eslint';

export default tseslint.config(
  { ignores: ['dist', 'data', 'node_modules', 'Research', 'References', 'tmp', '.temp'] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    files: ['server/**/*.ts', 'shared/**/*.ts', 'scripts/**/*.mjs', '*.config.{js,ts}'],
    languageOptions: { globals: globals.node },
  },
  {
    // Runs at Cloudflare, not in Node (docs/OWN-APP.md).
    files: ['deploy/site/*.mjs'],
    languageOptions: { globals: globals.worker },
  },
  {
    // The site on this computer, for a test (docs/WEB-APP.md).
    files: ['deploy/site/local*.mjs'],
    languageOptions: { globals: globals.node },
  },
  {
    files: ['deploy/site/public/*.js'],
    languageOptions: { globals: globals.browser },
  },
  {
    files: ['deploy/site/public/open-sw.js'],
    languageOptions: { globals: globals.serviceworker },
  },
  {
    files: ['client/**/*.{ts,tsx}'],
    languageOptions: { globals: globals.browser },
    plugins: { 'react-hooks': reactHooks },
    rules: reactHooks.configs.recommended.rules,
  },
  {
    rules: {
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_' }],
    },
  },
);
