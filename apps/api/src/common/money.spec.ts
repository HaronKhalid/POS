import {
  divHalfUp,
  fromMilli,
  fromPaisa,
  lineAmount,
  quantityForAmount,
  toMilli,
  toPaisa,
} from './money.js';

describe('money', () => {
  it('parses and formats paisa exactly', () => {
    expect(toPaisa('250')).toBe(25000n);
    expect(toPaisa('250.5')).toBe(25050n);
    expect(toPaisa('0.01')).toBe(1n);
    expect(toPaisa('999999999999.99')).toBe(99999999999999n);
    expect(fromPaisa(25050n)).toBe('250.50');
    expect(fromPaisa(5n)).toBe('0.05');
    expect(fromPaisa(-150n)).toBe('-1.50');
    expect(() => toPaisa('1.234')).toThrow();
    expect(() => toPaisa('-1')).toThrow();
  });

  it('parses and formats signed quantities in thousandths', () => {
    expect(toMilli('1.25')).toBe(1250n);
    expect(toMilli('-2')).toBe(-2000n);
    expect(fromMilli(1250n)).toBe('1.250');
    expect(fromMilli(-500n)).toBe('-0.500');
  });

  it('rounds half up', () => {
    expect(divHalfUp(5n, 10n)).toBe(1n); // 0.5 → 1
    expect(divHalfUp(4n, 10n)).toBe(0n);
    expect(divHalfUp(15n, 10n)).toBe(2n); // 1.5 → 2
    expect(divHalfUp(25n, 10n)).toBe(3n); // 2.5 → 3 (half-up, not banker's)
  });

  it('computes line amounts without floating point drift', () => {
    expect(lineAmount(toMilli('3'), toPaisa('0.10'))).toBe(30n); // 0.1 × 3 is 0.3, exactly
    expect(lineAmount(toMilli('1.333'), toPaisa('99.99'))).toBe(13329n); // 133.28667 → 133.29
    expect(lineAmount(toMilli('0.005'), toPaisa('1'))).toBe(1n); // 0.005 → 0.01 (half-up)
    expect(lineAmount(toMilli('0.004'), toPaisa('1'))).toBe(0n);
  });

  it('sells by amount', () => {
    expect(fromMilli(quantityForAmount(toPaisa('200'), toPaisa('160')))).toBe(
      '1.250',
    );
    expect(fromMilli(quantityForAmount(toPaisa('100'), toPaisa('300')))).toBe(
      '0.333',
    );
    expect(() => quantityForAmount(100n, 0n)).toThrow();
  });
});
