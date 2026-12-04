import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    // One project per workspace folder.
    projects: ['packages/*', 'demo/*', 'bench'],
  },
});
