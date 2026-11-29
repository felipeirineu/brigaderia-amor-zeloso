import { describe, expect, it } from 'vitest';
import {
  defaultIfoodDivisorBps,
  formatIfoodDivisor,
  ifoodPriceCents,
  parseIfoodDivisor,
} from './ifood-price';

describe('preço no iFood', () => {
  it('divide a venda direta por 0,72 e arredonda cada embalagem para cima', () => {
    expect(ifoodPriceCents(200, defaultIfoodDivisorBps)).toBe(278);
    expect(ifoodPriceCents(2400, defaultIfoodDivisorBps)).toBe(3334);
    expect(ifoodPriceCents(72, defaultIfoodDivisorBps)).toBe(100);
    expect(ifoodPriceCents(200, 10000)).toBe(200);
    expect(ifoodPriceCents(200, 100)).toBe(20000);
  });

  it('aceita vírgula, ponto e os valores já gravados com quatro casas', () => {
    expect(parseIfoodDivisor(' 0,72 ')).toBe(7200);
    expect(parseIfoodDivisor('0.01')).toBe(100);
    expect(parseIfoodDivisor('1,00')).toBe(10000);
    expect(parseIfoodDivisor(formatIfoodDivisor(7265))).toBe(7265);
    expect(formatIfoodDivisor(10000)).toBe('1,00');
    for (const invalid of [
      '',
      '0',
      '0,0099',
      '1,0001',
      '-0,72',
      '0,72001',
      '72%',
      '1e0',
    ])
      expect(parseIfoodDivisor(invalid)).toBeNull();
    for (const invalid of [0, 99, 10001, 7200.5])
      expect(() => ifoodPriceCents(200, invalid)).toThrow();
  });
});
