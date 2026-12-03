import { defineProject } from 'vitest/config';

// test/vscode/ runs inside VS Code (pnpm test:vscode), not in Vitest.
export default defineProject({
  test: { include: ['test/*.test.ts'] },
});
