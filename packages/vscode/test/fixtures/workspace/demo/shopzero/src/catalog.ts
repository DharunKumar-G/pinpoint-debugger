import { HttpError } from './errors';

/** Prices are in cents, weights in grams. */
export type Product = { id: string; name: string; price: number; weight: number };

const PRODUCTS: readonly Product[] = [
  { id: 'p1', name: 'Mug', price: 499, weight: 350 },
  { id: 'p2', name: 'Notebook', price: 299, weight: 200 },
  { id: 'p3', name: 'Lamp', price: 1999, weight: 1200 },
];

export function listProducts(): Product[] {
  return PRODUCTS.map((product) => ({ ...product }));
}

export function getProduct(id: string): Product {
  const product = PRODUCTS.find((candidate) => candidate.id === id);
  if (!product) throw new HttpError(404, 'PRODUCT_NOT_FOUND');
  return product;
}
