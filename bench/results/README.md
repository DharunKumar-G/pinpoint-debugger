# Benchmark results

Written by `pnpm bench` from the bug zoo (`bench/zoo/`, `bench/src/zoo.ts`). Every number below is also in the JSON file next to it; the charts show the same numbers.

## E1: shrinking

Each crash bug’s recorded session is replayed against its app and shrunk (delta debugging over the HTTP steps, then the values). Recorded steps against the minimal recipe, and the replays it took.

| Bug | Recorded steps | Minimal recipe | Keeps the trigger | Replays | Subsets asked | Time |
| --- | ---: | ---: | --- | ---: | ---: | ---: |
| booking/double-cancel | 72 | 4 | yes | 57 | 150 | 2.1 s |
| booking/empty-room-overlap | 59 | 4 | yes | 48 | 67 | 1.2 s |
| booking/move-to-new-room | 61 | 4 | yes | 55 | 111 | 1.5 s |
| notes/export-no-tags | 55 | 2 | yes | 22 | 44 | 0.8 s |
| notes/search-no-query | 70 | 1 | yes | 16 | 40 | 0.9 s |
| polls/results-no-votes | 47 | 2 | yes | 24 | 58 | 0.8 s |
| polls/vote-closed-poll | 72 | 5 | yes | 60 | 223 | 2.7 s |
| shopzero/qty-zero-checkout | 44 | 4 | yes | 29 | 59 | 1.6 s |
| tasks/bad-due-date | 56 | 1 | yes | 25 | 71 | 1.4 s |
| tasks/page-size-zero | 53 | 2 | yes | 18 | 28 | 0.6 s |
| tasks/title-not-string | 64 | 2 | yes | 23 | 47 | 1.0 s |

![E1: shrinking: e1-steps](e1-steps.svg)

![E1: shrinking: e1-replays](e1-replays.svg)
