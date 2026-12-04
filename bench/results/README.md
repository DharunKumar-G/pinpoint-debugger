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

## E2: localization

Where each variant ranks the faulty line of every crash (the rank counts tied lines against the ranking; EXAM is that rank over the app’s executable statement lines). a: the app’s own passing HTTP tests plus the recorded failing session, plain Ochiai. b: the shrink runs, plain Ochiai. c: Pinpoint’s ranking (crash stack, crash line, Ochiai, guards as a tie-break). d: claude-opus-5-5 given every source file and the failure signature, asked for five file:line suspects (cassette `bench/cassettes/e2.json`). The model sees the code as it runs without `--fixed`: the fixed-mode branches, flags and the lines they leave empty are cut, and its line numbers are mapped back to the files; a bare file name counts when one app file ends with it.

| Bug | Executable lines | a: app tests + session, Ochiai | b: shrink runs, Ochiai | c: Pinpoint | d: model, source only |
| --- | ---: | ---: | ---: | ---: | ---: |
| booking/double-cancel | 146 | 28 | 23 | 1 | 1 |
| booking/empty-room-overlap | 146 | 47 | 4 | 1 | 1 |
| booking/move-to-new-room | 146 | 27 | 18 | 5 | 1 |
| notes/export-no-tags | 160 | 50 | 14 | 1 | 2 |
| notes/search-no-query | 160 | 51 | 19 | 11 | 1 |
| polls/results-no-votes | 115 | 45 | 30 | 1 | 1 |
| polls/vote-closed-poll | 115 | 41 | 56 | 1 | 2 |
| shopzero/qty-zero-checkout | 198 | 45 | 10 | 1 | 1 |
| tasks/bad-due-date | 143 | 14 | 9 | 1 | 1 |
| tasks/page-size-zero | 143 | 52 | 31 | 1 | 2 |
| tasks/title-not-string | 143 | 15 | 20 | 1 | 1 |
| **Top 1** | | 0 | 0 | 9 | 8 |
| **Top 5** | | 0 | 1 | 10 | 11 |
| **Mean EXAM** | | 26.1 % | 15.7 % | 1.5 % | 0.9 % |

![E2: localization: e2-hits](e2-hits.svg)

![E2: localization: e2-exam](e2-exam.svg)
