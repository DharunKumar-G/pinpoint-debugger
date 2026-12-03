# ShopZero answer key

The planted bugs, with where they live and how to fix them. Tests and people use this file to check Pinpoint's answers.

**Never let this file reach an LLM:** keep it out of prompts, context packs, cassettes and fixtures. Nothing in `src/` hints at these bugs either.

| # | Bug | Added in | Status |
| --- | --- | --- | --- |
| 1 | Checkout crashes when every item has quantity 0 | P1.3 | planted |
| 2 | Login regex with catastrophic backtracking (ReDoS) | P2.5 | placeholder |
| 3 | Hallucinated package import (fixture) | P2.5 | placeholder |
| 4 | Hallucinated API call | P2.5 | placeholder |
| 5 | Orders IDOR: any user can read any order | P3.7 | placeholder |
| 6 | Password-reset token from `Math.random` | P4.2 | placeholder |

## 1. Checkout crashes when every item has quantity 0

- **File:** `demo/shopzero/src/checkout.ts`
- **Function:** `checkout`
- **Trigger:** create a cart, add an item, set its quantity to 0 (`PATCH /api/cart/:cartId/items/:productId` accepts 0 and keeps the item), then check out. That is the minimal recipe: these four requests and nothing else.
- **Cause:** the empty-cart guard checks `cart.items`, but shipping is computed from `billable`, the items with `qty > 0`. When every item has quantity 0, `cart.items` is not empty, so the guard passes, `billable` is empty, and `billable.reduce((a, b) => (b.weight > a.weight ? b : a))` has no initial value. It throws `TypeError: Reduce of empty array with no initial value`, and the error handler answers 500 `{ "error": "INTERNAL" }`.
- **Expected signature:** `TypeError`, route `POST /api/checkout`, top frame `demo/shopzero/src/checkout.ts:checkout`.
- **Fix:** reject an empty `billable` list with `HttpError(400, 'EMPTY_CART')` before the reduce. With `--fixed` (`AppOptions.fixed`), the app does exactly that and answers 400 `{ "error": "EMPTY_CART" }`.

## 2–6. Later bugs

Each is added by the task in the table and documented here with its file, function, cause and fix when it lands.
