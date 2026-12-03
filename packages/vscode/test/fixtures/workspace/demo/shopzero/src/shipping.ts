const EXTRA_ITEM_FEE = 50;

/** Shipping in cents: a rate band for the heaviest item, plus a small fee for each extra item. */
export function shippingFor(weightGrams: number, itemCount: number): number {
  return bandRate(weightGrams) + Math.max(0, itemCount - 1) * EXTRA_ITEM_FEE;
}

function bandRate(weightGrams: number): number {
  if (weightGrams <= 500) return 499;
  if (weightGrams <= 1000) return 799;
  return 1299;
}
