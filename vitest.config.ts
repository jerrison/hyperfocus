import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    projects: [
      'packages/core/vitest.config.ts',
      'packages/ui/vitest.config.ts',
      {
        test: {
          name: 'desktop',
          environment: 'node',
          include: ['apps/desktop/src/**/*.test.ts'],
        },
      },
    ],
  },
});
