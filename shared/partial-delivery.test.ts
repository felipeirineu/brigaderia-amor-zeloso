import { expect, it } from 'vitest';
import { calculatePartial } from './partial-delivery';
const normal = {
  id: 'a',
  quantity: 4,
  units_per_box: 2,
  unit_price_cents: 1000,
};
const kit = {
  id: 'b',
  quantity: 2,
  units_per_box: 4,
  unit_price_cents: 2200,
  kit_id: 'kit',
};
it('cobra embalagens e kits que ficaram e limita a troca aos doces fora dos kits', () => {
  const data = [
    { id: 'a', delivered: 1, stock: 1, loss: 1, sampling: 1 },
    { id: 'b', delivered: 1, stock: 0, loss: 0, sampling: 1 },
  ];
  expect(calculatePartial([normal, kit], data, 5)).toMatchObject({
    ordered: 16,
    delivered: 6,
    charged: 4,
    exchangeUnits: 2,
    discount: 1000,
    total: 2200,
  });
  expect(calculatePartial([normal, kit], data, 1).total).toBe(2700);
});
it('recusa sobras faltando, negativa e ids duplicados', () => {
  const line = { id: 'a', delivered: 1, stock: 1, loss: 1, sampling: 0 };
  expect(() => calculatePartial([normal], [line], 0)).toThrow();
  expect(() => calculatePartial([normal], [line, { ...line }], 0)).toThrow();
  expect(() =>
    calculatePartial([normal], [{ ...line, stock: 3, sampling: -1 }], 0),
  ).toThrow();
});
