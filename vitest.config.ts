import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

// Node reads this at process start, so it must be in the environment before test forks spawn.
process.env['NODE_EXTRA_CA_CERTS'] = fileURLToPath(new URL('tests/fixtures/imap/certs/ca.crt', import.meta.url));

export default defineConfig({
  test: {
    projects: [
      { test: { name: 'unit', include: ['apps/*/src/**/*.test.ts'] } },
      {
        test: {
          name: 'integration',
          include: ['tests/integration/**/*.test.ts'],
          pool: 'forks',
          // All files share one IMAP fixture.
          fileParallelism: false,
          testTimeout: 30_000,
          hookTimeout: 60_000,
        },
      },
    ],
  },
});
