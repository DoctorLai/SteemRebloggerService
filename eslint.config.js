'use strict';

const js = require('@eslint/js');
const globals = require('globals');

const VITEST_GLOBALS = Object.fromEntries(
  ['describe', 'it', 'beforeAll', 'afterAll', 'beforeEach', 'afterEach', 'expect', 'vi'].map(
    (name) => [name, 'readonly'],
  ),
);

module.exports = [
  {
    ignores: ['coverage/', 'dist/', 'node_modules/'],
  },
  js.configs.recommended,
  {
    files: ['**/*.js'],
    languageOptions: {
      ecmaVersion: 'latest',
      sourceType: 'commonjs',
      globals: {
        ...globals.node,
      },
    },
    linterOptions: {
      reportUnusedDisableDirectives: 'error',
    },
    rules: {
      curly: ['error', 'all'],
      eqeqeq: ['error', 'always'],
      'no-console': 'error',
      'no-implicit-coercion': 'error',
      'no-param-reassign': 'error',
      'no-shadow': 'error',
      'no-throw-literal': 'error',
      'no-unused-vars': ['error', { argsIgnorePattern: '^_', caughtErrors: 'all' }],
      'no-var': 'error',
      'object-shorthand': ['error', 'always'],
      'prefer-const': 'error',
      'prefer-template': 'error',
      strict: ['error', 'global'],
    },
  },
  {
    // Browser scripts of the documentation site. The pure modules also export
    // themselves through `module.exports` so that the tests can load them.
    files: ['site/**/*.js'],
    languageOptions: {
      sourceType: 'script',
      globals: {
        ...globals.browser,
        module: 'readonly',
      },
    },
  },
  {
    files: ['test/**/*.js'],
    languageOptions: {
      globals: VITEST_GLOBALS,
    },
  },
];
