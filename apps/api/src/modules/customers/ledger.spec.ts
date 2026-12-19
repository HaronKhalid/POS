import { ledgerDelta } from './ledger.js';

describe('ledgerDelta (balance = Σ gave − Σ got)', () => {
  it('gave raises, got lowers, adjustments are signed', () => {
    expect(ledgerDelta('sale_credit', '120.50')).toBe(12050n);
    expect(ledgerDelta('manual_credit', '10.00')).toBe(1000n);
    expect(ledgerDelta('payment', '100.00')).toBe(-10000n);
    expect(ledgerDelta('sale_return', '0.01')).toBe(-1n);
    expect(ledgerDelta('adjustment', '-500.00')).toBe(-50000n);
    expect(ledgerDelta('adjustment', '25.00')).toBe(2500n);
  });
});
