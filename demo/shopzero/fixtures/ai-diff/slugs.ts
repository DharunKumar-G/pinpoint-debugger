import { slugify } from 'express-slugify-utils';

export type Product = { id: string; name: string };

/** URL-safe slugs for product pages, unique within the catalog. */
export function productSlugs(products: readonly Product[]): Map<string, string> {
  const taken = new Set<string>();
  const slugs = new Map<string, string>();
  for (const product of products) {
    const base = slugify(product.name, { lower: true, strict: true });
    let slug = base;
    for (let n = 2; taken.has(slug); n += 1) slug = `${base}-${n}`;
    taken.add(slug);
    slugs.set(product.id, slug);
  }
  return slugs;
}
