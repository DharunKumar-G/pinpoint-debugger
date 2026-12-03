import { defineConfig } from 'vitest/config';

// Gate tests, one project per gate: `pnpm e2e --project spine`. Not part of `pnpm check`.
export default defineConfig({
  test: {
    projects: [
      {
        test: {
          name: 'spine',
          include: ['e2e/spine.e2e.test.ts'],
          testTimeout: 600_000,
          hookTimeout: 120_000,
        },
      },
      {
        test: {
          name: 'localize',
          include: ['e2e/localize.e2e.test.ts'],
          testTimeout: 600_000,
          hookTimeout: 120_000,
        },
      },
      {
        test: {
          name: 'repair',
          include: ['e2e/repair.e2e.test.ts'],
          testTimeout: 1_800_000,
          hookTimeout: 600_000,
        },
      },
    ],
  },
});
