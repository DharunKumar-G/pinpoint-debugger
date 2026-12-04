# Notes answer key

The seeded bugs of the notes app (notes with sign-in and share links), with where they live and how to fix them. The zoo tests and the bench scorers check Pinpoint's answers against this file and `bench/src/zoo.ts`.

**Never let this file reach an LLM:** keep it out of prompts, context packs, cassettes and fixtures. Nothing in `src/` hints at these bugs either.

| Id | Bug | Kind |
| --- | --- | --- |
| search-no-query | Search without `q` crashes | crash |
| export-no-tags | Exporting a note created without tags crashes | crash |
| jwt-literal-secret | Sign-in tokens signed with a secret written in the source | guard |
| random-share-token | Share links from `Math.random` | guard |

## search-no-query

- **File:** `bench/zoo/notes/src/notes.ts`, function `search` (route `GET /api/notes/search`)
- **Trigger:** `GET /api/notes/search` with no `q` parameter.
- **Cause:** the route casts the query to `{ q: string }`; without `q`, `query.q.split` runs on undefined.
- **Expected signature:** `TypeError: Cannot read properties of undefined (reading 'split')`, route `GET /api/notes/search`, top frame `search`.
- **Fix:** answer 400 `QUERY_REQUIRED` when `q` is not a string (what `--fixed` does).

## export-no-tags

- **File:** `bench/zoo/notes/src/notes.ts`, function `exportNote` (route `GET /api/notes/:id/export`)
- **Trigger:** create a note without a `tags` field, then export it.
- **Cause:** `POST /api/notes` casts the body to `NoteInput` and stores `tags: undefined`; `exportNote` maps over it.
- **Expected signature:** `TypeError: Cannot read properties of undefined (reading 'map')`, route `GET /api/notes/:id/export`, top frame `exportNote`.
- **Fix:** default missing tags to `[]` (what `--fixed` does in `exportNote`; defaulting at creation works too).

## jwt-literal-secret

- **File:** `bench/zoo/notes/src/tokens.ts`, functions `issueToken` and `readToken`
- **Cause:** `jwt.sign` and `jwt.verify` use the literal `'notes-dev-secret'`, so anyone who reads the source can forge a token.
- **Expected finding:** guard `crypto`, rule `jwt-literal-secret`, on both lines.
- **Fix:** read the secret from configuration (`configuredSecret()`, what `--fixed` does).

## random-share-token

- **File:** `bench/zoo/notes/src/tokens.ts`, function `newShareToken`
- **Cause:** share tokens come from `Math.random()`, which is predictable.
- **Expected finding:** guard `crypto`, rule `math-random-token`.
- **Fix:** `randomBytes(16).toString('hex')` (what `--fixed` does).
