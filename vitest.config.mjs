import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    globals: true,
    environment: 'node',
    include: ['test/**/*.test.js'],
    coverage: {
      provider: 'v8',
      include: [
        'src/**/*.js',
        'scripts/**/*.js',
        'site/assets/i18n.js',
        'site/assets/config-builder.js',
      ],
      // json-summary and json feed the coverage comment on pull requests.
      reporter: ['text', 'json-summary', 'json'],
      reportOnFailure: true,
      thresholds: {
        lines: 90,
        branches: 85,
        functions: 90,
        statements: 90,
      },
    },
  },
});
