import { isWholeQuantity, moneySchema, quantitySchema } from './decimal.js';

describe('decimal schemas', () => {
  it('canonicalises money to 2 decimals', () => {
    expect(moneySchema.parse('250')).toBe('250.00');
    expect(moneySchema.parse('250.5')).toBe('250.50');
    expect(moneySchema.parse('0')).toBe('0.00');
    expect(moneySchema.parse(' 99.99 ')).toBe('99.99');
  });

  it('rejects negatives, 3+ decimals, leading zeros, numbers and exponent forms', () => {
    for (const bad of [
      '-1',
      '1.234',
      '01',
      '1e3',
      '',
      '.5',
      '1.',
      'abc',
      '1,000',
    ]) {
      expect(moneySchema.safeParse(bad).success).toBe(false);
    }
    expect(moneySchema.safeParse(250).success).toBe(false); // JSON numbers are refused
  });

  it('caps money at 12 integer digits (fits NUMERIC(14,2))', () => {
    expect(moneySchema.safeParse('999999999999.99').success).toBe(true);
    expect(moneySchema.safeParse('1000000000000').success).toBe(false);
  });

  it('canonicalises quantities to 3 decimals', () => {
    expect(quantitySchema.parse('1.25')).toBe('1.250');
    expect(quantitySchema.parse('12')).toBe('12.000');
    expect(quantitySchema.safeParse('1.2345').success).toBe(false);
  });

  it('detects whole quantities', () => {
    expect(isWholeQuantity('5.000')).toBe(true);
    expect(isWholeQuantity('5.500')).toBe(false);
  });
});
