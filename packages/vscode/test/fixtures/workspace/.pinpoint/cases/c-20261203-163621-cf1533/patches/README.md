# Fixture patch for "Apply verified fix"

`p766ba51e.diff` is the real diff of the quantity-0 fix against `demo/shopzero/src/checkout.ts`,
produced by `withWorkspace` (packages/repair) from one search/replace edit. Its id is
`patchIdOf(diff)`. The gate report `p766ba51e.gates.json` is hand-made for the UI test (all eight
gates green); the gates were not run for this fixture. Real reports come from `pinpoint fix`.
