export type Order = {
  id: string;
  customer: string;
  product: string;
  country: string;
  status: string;
  amount: number;
  quantity: number;
  placed: string;
  paid: boolean;
  note: string;
};

export const STATUSES = ['Processing', 'Shipped', 'Delivered', 'Cancelled'] as const;
const CUSTOMERS = [
  'Aster Studio',
  'Birch Supply',
  'Cedar Works',
  'Dune Design',
  'Elm Office',
  'Fern House',
] as const;
const PRODUCTS = [
  'Desk lamp',
  'Oak desk',
  'Task chair',
  'Monitor arm',
  'Wool rug',
  'Shelf unit',
] as const;
const COUNTRIES = ['Germany', 'France', 'Portugal', 'Sweden'] as const;

// A fixed seed shows the same orders on every run.
let seed = 42;
function random() {
  seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
  return seed / 2 ** 32;
}
function pick<T>(values: readonly [T, ...T[]]): T {
  return values[Math.floor(random() * values.length)] ?? values[0];
}

export const orders: Order[] = Array.from({ length: 200 }, (_, index) => {
  const quantity = 1 + Math.floor(random() * 8);
  return {
    id: `ORD-${String(index + 1001)}`,
    customer: pick(CUSTOMERS),
    product: pick(PRODUCTS),
    country: pick(COUNTRIES),
    status: pick(STATUSES),
    amount: quantity * (25 + Math.floor(random() * 175)),
    quantity,
    placed: `2026-11-${String(1 + Math.floor(random() * 28)).padStart(2, '0')}`,
    paid: random() > 0.3,
    note: index % 4 === 0 ? '' : index % 3 === 0 ? 'Gift wrap' : 'Standard delivery',
  };
});
