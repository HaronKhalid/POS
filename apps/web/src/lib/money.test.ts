import { describe, expect, it } from 'vitest';
import {
  decimalSign,
  formatMoney,
  formatMoneyCompact,
  formatPct,
  formatQuantity,
  fromPaisa,
  isMoneyString,
  isQuantityString,
  parseScaled,
  sumMoney,
  toPaisa,
} from './money';
import { refundPreview } from './refund';
import { sharePct } from '../pages/SalesAnalysis';
import { countDelta } from '../pages/Products';

describe('money parsing (BigInt paisa, never floats)', () => {
  it('parses decimal strings exactly', () => {
    expect(toPaisa('48750.00')).toBe(4875000n);
    expect(toPaisa('0.1')).toBe(10n);
    expect(toPaisa('250')).toBe(25000n);
    expect(toPaisa('-315.5')).toBe(-31550n);
  });
  it('rounds half up past the scale', () => {
    expect(toPaisa('1.005')).toBe(101n);
    expect(toPaisa('1.004')).toBe(100n);
    expect(toPaisa('12.3456')).toBe(1235n);
  });
  it('round-trips', () => {
    expect(fromPaisa(4875000n)).toBe('48750.00');
    expect(fromPaisa(5n)).toBe('0.05');
    expect(fromPaisa(-31550n)).toBe('-315.50');
  });
  it('rejects non-decimals', () => {
    expect(() => toPaisa('1e3')).toThrow();
    expect(() => toPaisa('abc')).toThrow();
  });
  it('sums without float drift', () => {
    expect(sumMoney(['0.10', '0.20'])).toBe('0.30');
    expect(sumMoney(['999999999999.99', '0.01'])).toBe('1000000000000.00');
  });
});

describe('formatMoney', () => {
  it('formats as in the design', () => {
    expect(formatMoney('48750.00')).toBe('PKR 48,750');
    expect(formatMoney('369')).toBe('PKR 369');
    expect(formatMoney('1571300.50')).toBe('PKR 1,571,300.50');
    expect(formatMoney('740.00', { currency: false })).toBe('740');
    expect(formatMoney('740', { currency: false, decimals: 'always' })).toBe('740.00');
    expect(formatMoney('-315.00')).toBe('−PKR 315');
    expect(formatMoney('12.00', { signed: true })).toBe('+PKR 12');
  });
  it('handles missing and bad values', () => {
    expect(formatMoney(null)).toBe('—');
    expect(formatMoney(undefined)).toBe('—');
    expect(formatMoney('nope')).toBe('—');
  });
  it('compacts for axes', () => {
    expect(formatMoneyCompact('950')).toBe('950');
    expect(formatMoneyCompact('48750')).toBe('48.8K');
    expect(formatMoneyCompact('3200000', { currency: true })).toBe('PKR 3.2M');
    expect(formatMoneyCompact('1250000')).toBe('1.25M');
  });
});

describe('quantities and percentages', () => {
  it('formats quantities with units', () => {
    expect(formatQuantity('1.250', 'kg')).toBe('1.25 kg');
    expect(formatQuantity('12.000', 'piece')).toBe('12 pcs');
    expect(formatQuantity('7.500')).toBe('7.5');
    expect(formatQuantity('1912.000', 'kg')).toBe('1,912 kg');
  });
  it('validates input strings', () => {
    expect(isMoneyString('250')).toBe(true);
    expect(isMoneyString('250.505')).toBe(false);
    expect(isMoneyString('-1')).toBe(false);
    expect(isQuantityString('1.250')).toBe(true);
    expect(isQuantityString('1.2505')).toBe(false);
  });
  it('signs and percentages', () => {
    expect(formatPct('12.0')).toBe('+12.0%');
    expect(formatPct('-3.5')).toBe('−3.5%');
    expect(decimalSign('0.00')).toBe(0);
    expect(decimalSign('-0.01')).toBe(-1);
    expect(sharePct('38900', '1571300')).toBe('2.5');
    expect(sharePct('1', '0')).toBeNull();
  });
  it('stock count delta is exact', () => {
    expect(countDelta('7.5', '7.500')).toBe('0.000');
    expect(countDelta('3', '4.250')).toBe('-1.250');
    expect(parseScaled(countDelta('10', '0.001'), 3)).toBe(9999n);
  });
});

describe('refund preview (contract §6 proration)', () => {
  const lines = [
    { lineTotal: '500.00', quantity: '2.000' },
    { lineTotal: '100.00', quantity: '3.000' },
  ];
  it('prorates with half-up rounding', () => {
    expect(refundPreview(lines, ['1', undefined])).toBe('250.00');
    expect(refundPreview(lines, [undefined, '1'])).toBe('33.33');
    expect(refundPreview(lines, [undefined, '2'])).toBe('66.67');
  });
  it('refunds the whole line exactly', () => {
    expect(refundPreview(lines, ['2', '3'])).toBe('600.00');
  });
});
