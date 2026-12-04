import { defineProject } from 'vitest/config';

export default defineProject({
  test: {
    name: '@pinpoint/bench',
    // The zoo and E1 files start app processes and shrink real sessions; one file at a time keeps
    // the full run from starving the other projects' timing-sensitive tests.
    fileParallelism: false,
  },
});
