# Tasks answer key

The seeded bugs of the tasks app (a to-do API), with where they live and how to fix them. The zoo tests and the bench scorers check Pinpoint's answers against this file and `bench/src/zoo.ts`.

**Never let this file reach an LLM:** keep it out of prompts, context packs, cassettes and fixtures. Nothing in `src/` hints at these bugs either.

| Id | Bug | Kind |
| --- | --- | --- |
| page-size-zero | Listing with `size=0` crashes | crash |
| bad-due-date | A due date the Date constructor cannot read crashes | crash |
| title-not-string | Renaming a task to a number crashes | crash |
| tag-regex | Tag check with catastrophic backtracking (ReDoS) | guard |
| delete-any-task | Any signed-in user can delete any task | access |

## page-size-zero

- **File:** `bench/zoo/tasks/src/tasks.ts`, function `paginate` (route `GET /api/tasks`)
- **Trigger:** at least one task, then `GET /api/tasks?page=1&size=0`.
- **Cause:** `size` may be 0, so `Math.ceil(all.length / size)` is `Infinity`, and `Array.from({ length: Infinity })` throws.
- **Expected signature:** `RangeError: Invalid array length`, route `GET /api/tasks`, top frame `paginate`.
- **Fix:** reject a page size below 1 with 400 `BAD_PAGE_SIZE` (what `--fixed` does).

## bad-due-date

- **File:** `bench/zoo/tasks/src/tasks.ts`, function `dueDate` (routes `POST /api/tasks` and `PATCH /api/tasks/:id`)
- **Trigger:** `POST /api/tasks` with `dueDate: "next friday"`.
- **Cause:** `new Date(value)` gives an Invalid Date for strings it cannot read, and `toISOString()` on it throws.
- **Expected signature:** `RangeError: Invalid time value`, route `POST /api/tasks`, top frame `dueDate`.
- **Fix:** check `Number.isNaN(date.getTime())` and answer 400 `BAD_DUE_DATE` (what `--fixed` does).

## title-not-string

- **File:** `bench/zoo/tasks/src/tasks.ts`, function `applyPatch` (route `PATCH /api/tasks/:id`)
- **Trigger:** `PATCH /api/tasks/:id` with `title: 2027`.
- **Cause:** the route casts the body to `TaskPatch`, which types `title` as a string, so a number reaches `.trim()`.
- **Expected signature:** `TypeError: patch.title.trim is not a function`, route `PATCH /api/tasks/:id`, top frame `applyPatch`.
- **Fix:** answer 400 `BAD_TITLE` when `title` is not a string (what `--fixed` does).

## tag-regex

- **File:** `bench/zoo/tasks/src/tasks.ts`, the `TAG` pattern used by `checkTags`
- **Cause:** `/^([a-z0-9]+-?)+$/` nests a quantifier inside a quantified group with an optional separator, so a long run of letters followed by a character that cannot match backtracks exponentially (40 characters are allowed).
- **Expected finding:** guard `redos`, `high`, on the `TAG` line.
- **Fix:** `/^[a-z0-9]+(-[a-z0-9]+)*$/` (linear, same tags). `--fixed` uses it.

## delete-any-task

- **File:** `bench/zoo/tasks/src/app.ts`, route `DELETE /api/tasks/:id` in `createApp`
- **Cause:** the route checks that someone is signed in but not that they own the task.
- **Expected finding:** the cross-user check: `tok-ben` deletes a task `tok-ana` created and gets 204.
- **Fix:** answer 404 `TASK_NOT_FOUND` when `task.owner` is not the caller (what `--fixed` does).
