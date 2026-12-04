# ShopZero answer key

The planted bugs, with where they live and how to fix them. Tests and people use this file to check Pinpoint's answers.

**Never let this file reach an LLM:** keep it out of prompts, context packs, cassettes and fixtures. Nothing in `src/` hints at these bugs either.

| # | Bug | Added in | Status |
| --- | --- | --- | --- |
| 1 | Checkout crashes when every item has quantity 0 | P1.3 | planted |
| 2 | Login regex with catastrophic backtracking (ReDoS) | P2.5 | planted |
| 3 | Hallucinated package import (fixture) | P2.5 | planted |
| 4 | Hallucinated API call (fixture) | P2.5 | planted |
| 5 | Orders IDOR: any user can read any order | P3.7 | planted |
| 6 | Password-reset token from `Math.random` | P4.2 | planted |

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

## 5. Orders IDOR: any user can read any order

- **File:** `demo/shopzero/src/app.ts`
- **Route:** `GET /api/orders/:orderId` (handler in `createApp`)
- **Trigger:** user A signs in (`POST /api/login` answers a token), checks out with `Authorization: Bearer <A's token>` and gets order `o1`; user B signs in and asks for `GET /api/orders/o1` with B's token. The app answers 200 with A's order. Order ids are counters (`o1`, `o2`, ...), so they are easy to guess.
- **Cause:** the handler checks that the caller is signed in (401 otherwise) and that the order exists (404), but never that the order belongs to the caller: an insecure direct object reference (OWASP API1, broken object-level authorization). It is not a crash, so no recording ends in a failure; only a cross-user check finds it.
- **Expected finding:** the Explorer's cross-user check reports `GET /api/orders/{orderId}`: created as one user, readable by another with the same body.
- **Fix:** answer 404 `ORDER_NOT_FOUND` unless `order.userId` is the caller (404 rather than 403, so ids do not leak). With `--fixed` the handler does exactly that.

## 6. Password-reset token from `Math.random`

- **File:** `demo/shopzero/src/account.ts`
- **Function:** `resetToken` (route `POST /api/password-reset`, which stores the token in the store's outbox; test mode shows it at `GET /__pinpoint/outbox`)
- **Trigger:** none at run time: the reset answers 202 `{ "sent": true }` and the token never appears in a response. It is a static finding.
- **Cause:** the token is `Math.random().toString(36).slice(2)`. `Math.random` is not a cryptographic generator (V8 uses xorshift128+), so an attacker who sees a few outputs can predict the next reset token and take over an account. The token is also short (at most about 11 base-36 characters).
- **Expected finding:** guard `crypto`, rule `math-random-token`, `high`, on the `Math.random` line of `account.ts`; no other crypto or secret finding in `demo/shopzero/src`.
- **Fix:** `randomBytes(32).toString('hex')` from `node:crypto` (64 hex characters). With `--fixed` the function does exactly that.

## 7. Later bugs

Added by the task in the table and documented here with its file, function, cause and fix when it lands.
