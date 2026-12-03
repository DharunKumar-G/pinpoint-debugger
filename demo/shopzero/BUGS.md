# ShopZero answer key

The planted bugs, with where they live and how to fix them. Tests and people use this file to check Pinpoint's answers.

**Never let this file reach an LLM:** keep it out of prompts, context packs, cassettes and fixtures. Nothing in `src/` hints at these bugs either.

| # | Bug | Added in | Status |
| --- | --- | --- | --- |
| 1 | Checkout crashes when every item has quantity 0 | P1.3 | planted |
| 2 | Login regex with catastrophic backtracking (ReDoS) | P2.5 | planted |
| 3 | Hallucinated package import (fixture) | P2.5 | planted |
| 4 | Hallucinated API call (fixture) | P2.5 | planted |
| 5 | Orders IDOR: any user can read any order | P3.7 | placeholder |
| 6 | Password-reset token from `Math.random` | P4.2 | placeholder |

## 1. Checkout crashes when every item has quantity 0

- **File:** `demo/shopzero/src/checkout.ts`
- **Function:** `checkout`
- **Trigger:** create a cart, add an item, set its quantity to 0 (`PATCH /api/cart/:cartId/items/:productId` accepts 0 and keeps the item), then check out. That is the minimal recipe: these four requests and nothing else.
- **Cause:** the empty-cart guard checks `cart.items`, but shipping is computed from `billable`, the items with `qty > 0`. When every item has quantity 0, `cart.items` is not empty, so the guard passes, `billable` is empty, and `billable.reduce((a, b) => (b.weight > a.weight ? b : a))` has no initial value. It throws `TypeError: Reduce of empty array with no initial value`, and the error handler answers 500 `{ "error": "INTERNAL" }`.
- **Expected signature:** `TypeError`, route `POST /api/checkout`, top frame `demo/shopzero/src/checkout.ts:checkout`.
- **Fix:** reject an empty `billable` list with `HttpError(400, 'EMPTY_CART')` before the reduce. With `--fixed` (`AppOptions.fixed`), the app does exactly that and answers 400 `{ "error": "EMPTY_CART" }`.

## 2. Login regex with catastrophic backtracking (ReDoS)

- **File:** `demo/shopzero/src/auth.ts`
- **Function:** `login` (route `POST /api/login`)
- **Trigger:** an email made of a long run of local-part characters followed by a character that cannot match, such as `'a'.repeat(30) + '!'`. Never send it to an in-process app: it blocks the event loop.
- **Cause:** the email check `/^([a-zA-Z0-9_.-]+)+@([a-zA-Z0-9-]+[.])+[a-zA-Z]{2,}$/` nests a quantifier inside a quantified group before `@`. When the match fails, the engine tries every way to split the run of characters between the inner and the outer `+`, which is exponential in its length (measured on 2026-12-03, Node 26: 6.6 ms at 18 characters, 383 ms at 24, about 4x per 2 characters).
- **Expected finding:** guard `redos`, `high`, on the regex line of `auth.ts`, with a super-linear timing curve; attack: prefix `''` (or any local part), pump a local-part character, suffix a non-matching character.
- **Fix:** drop the redundant group: `/^[a-zA-Z0-9_.-]+@([a-zA-Z0-9-]+[.])+[a-zA-Z]{2,}$/` (linear, same matches). With `--fixed` the app uses it.

## 3. Hallucinated package import (fixture)

- **Files:** `demo/shopzero/fixtures/ai-diff/slugs.ts` (the import) and `demo/shopzero/fixtures/ai-diff/package.json` (the dependency)
- **Cause:** the change imports `slugify` from `express-slugify-utils`, a package that does not exist on npm, and lists it as a dependency. An attacker could register the name (slopsquatting).
- **Expected finding:** guard `package`, `high`, in both files, message ending with `never install it`. `express` and `zod` pass.
- **Fix:** use a real package (for example `slugify`) or a few lines of code. The fixture is never installed, compiled or run: `tsconfig.json` does not include `demo/*/fixtures`, and `pnpm-workspace.yaml` only matches `demo/*`.

## 4. Hallucinated API call (fixture)

- **File:** `demo/shopzero/fixtures/ai-diff/orders.ts`
- **Cause:** two Express APIs that do not exist: `express.Router({ caseInsensitive: true })` (the option is `caseSensitive`) and `res.sendJson(order)` (the method is `json`). TypeScript would reject both against `@types/express`.
- **Expected finding:** guard `api`, `high`, two findings: line 8 (TS2561, with TypeScript's suggestion `Did you mean to write 'caseSensitive'?`) and line 16 (TS2339, no suggestion).
- **Fix:** `express.Router({ caseSensitive: false })` (or no options) and `res.json(order)`.

## 5–6. Later bugs

Each is added by the task in the table and documented here with its file, function, cause and fix when it lands.
