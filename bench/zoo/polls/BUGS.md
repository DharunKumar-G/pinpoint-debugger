# Polls answer key

The seeded bugs of the polls app (questions, options and votes), with where they live and how to fix them. The zoo tests and the bench scorers check Pinpoint's answers against this file and `bench/src/zoo.ts`.

**Never let this file reach an LLM:** keep it out of prompts, context packs, cassettes and fixtures. Nothing in `src/` hints at these bugs either.

| Id | Bug | Kind |
| --- | --- | --- |
| results-no-votes | Results of a poll nobody voted in crash | crash |
| vote-closed-poll | A vote on a closed poll crashes | crash |
| unknown-package | Import of a package that does not exist on npm (fixture) | guard |

## results-no-votes

- **File:** `bench/zoo/polls/src/polls.ts`, function `results` (route `GET /api/polls/:pollId/results`)
- **Trigger:** create a poll and read its results before anyone votes.
- **Cause:** the leader is found with `reduce` over the options that have votes, without an initial value; with no votes that list is empty.
- **Expected signature:** `TypeError: Reduce of empty array with no initial value`, route `GET /api/polls/:pollId/results`, top frame `results`.
- **Fix:** return `winner: null` when nobody voted (what `--fixed` does).

## vote-closed-poll

- **File:** `bench/zoo/polls/src/polls.ts`, function `vote` (route `POST /api/polls/:pollId/votes`)
- **Trigger:** close a poll, then vote for one of its options.
- **Cause:** closing moves the counts from `tally` to `final` and empties `tally`; the option id is still valid, so `tally.find` returns undefined and `count++` throws.
- **Expected signature:** `TypeError: Cannot read properties of undefined (reading 'count')`, route `POST /api/polls/:pollId/votes`, top frame `vote`.
- **Fix:** answer 409 `POLL_CLOSED` for a closed poll (what `--fixed` does).

## unknown-package

- **Files:** `bench/zoo/polls/fixtures/ai-diff/export.ts` and its `package.json`
- **Cause:** imports `toCsv` from `express-poll-tally-csv`, a package that does not exist on npm (an attacker could register the name).
- **Expected finding:** guard `package`, `high`, in both files.
- **Fix:** a few lines of code, or a real CSV package. The fixture is never installed, compiled or run.
