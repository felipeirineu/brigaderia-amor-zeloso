import { expect, it } from 'vitest';
import { readyBalance, readyProfit, repackQuantity } from './ready-stock';

it('impede saldo negativo e troca conserva unidades físicas', () => {
  expect(readyBalance(12, -12)).toBe(0);
  expect(() => readyBalance(11, -12)).toThrow();
  expect(repackQuantity(12, 1, 2)).toBe(24);
  expect(repackQuantity(1, 12, 24)).toBe(2);
  expect(() => repackQuantity(1, 12, 25)).toThrow();
});
it('arredonda a comissão ao centavo e preserva lucro desconhecido', () => {
  expect(readyProfit(3890, 7200, 1400)).toEqual({
    commission_cents: 1089,
    profit_cents: 1401,
  });
  expect(readyProfit(3890, 10000, null)).toEqual({
    commission_cents: 0,
    profit_cents: null,
  });
});
