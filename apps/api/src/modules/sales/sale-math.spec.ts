import {
  computeSale,
  type SaleLineInput,
  type SalePaymentInput,
  type SaleTotalsInput,
} from './sale-math.js';

const totals = (t: Partial<SaleTotalsInput>): SaleTotalsInput => ({
  subtotal: '0.00',
  discountTotal: '0.00',
  taxTotal: '0.00',
  grandTotal: '0.00',
  paidTotal: '0.00',
  changeDue: '0.00',
  ...t,
});
const line = (l: Partial<SaleLineInput>): SaleLineInput => ({
  quantity: '1',
  unitPrice: '0',
  discountAmount: '0',
  ...l,
});
const cash = (amount: string, tendered = amount): SalePaymentInput => ({
  method: 'cash',
  amount,
  tendered,
});

describe('computeSale', () => {
  it('the receipt in scratchpad §32: milk ×2 @250 + biscuits ×3 @80, paid 800', () => {
    const r = computeSale(
      [
        line({ quantity: '2', unitPrice: '250' }),
        line({ quantity: '3', unitPrice: '80' }),
      ],
      [cash('740', '800')],
      totals({
        subtotal: '740',
        grandTotal: '740',
        paidTotal: '740',
        changeDue: '60',
      }),
    );
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.sale.totals).toEqual({
        subtotal: '740.00',
        discountTotal: '0.00',
        taxTotal: '0.00',
        grandTotal: '740.00',
        paidTotal: '740.00',
        changeDue: '60.00',
      });
      expect(r.sale.lines.map((l) => l.lineTotal)).toEqual([
        '500.00',
        '240.00',
      ]);
    }
  });

  it('decimal quantities round each line half-up to the paisa', () => {
    // 1.333 kg × 99.99 = 133.28667 → 133.29
    const r = computeSale(
      [line({ quantity: '1.333', unitPrice: '99.99' })],
      [cash('133.29', '200')],
      totals({
        subtotal: '133.29',
        grandTotal: '133.29',
        paidTotal: '133.29',
        changeDue: '66.71',
      }),
    );
    expect(r.ok).toBe(true);
  });

  it('line discounts reduce the total and cannot exceed the line', () => {
    const ok = computeSale(
      [line({ quantity: '2', unitPrice: '250', discountAmount: '20' })],
      [cash('480')],
      totals({
        subtotal: '500',
        discountTotal: '20',
        grandTotal: '480',
        paidTotal: '480',
      }),
    );
    expect(ok.ok).toBe(true);

    const bad = computeSale(
      [line({ quantity: '1', unitPrice: '10', discountAmount: '11' })],
      [cash('0.01')],
      totals({ subtotal: '10', discountTotal: '11' }),
    );
    expect(bad.ok).toBe(false);
  });

  it('sell-by-amount: Rs 200 of sugar at 160/kg is 1.250 kg and the line is exactly 200', () => {
    const r = computeSale(
      [line({ quantity: '1.250', unitPrice: '160', amountEntered: '200' })],
      [cash('200')],
      totals({ subtotal: '200', grandTotal: '200', paidTotal: '200' }),
    );
    expect(r.ok).toBe(true);
    // Rs 100 at 300/kg: 0.333 kg, but the line stays 100.00 (not 99.90).
    const r2 = computeSale(
      [line({ quantity: '0.333', unitPrice: '300', amountEntered: '100' })],
      [cash('100')],
      totals({ subtotal: '100', grandTotal: '100', paidTotal: '100' }),
    );
    expect(r2.ok).toBe(true);
    const wrongQty = computeSale(
      [line({ quantity: '0.334', unitPrice: '300', amountEntered: '100' })],
      [cash('100')],
      totals({ subtotal: '100', grandTotal: '100', paidTotal: '100' }),
    );
    expect(wrongQty.ok).toBe(false);
  });

  it('rejects totals that disagree with the server, naming the field', () => {
    const r = computeSale(
      [line({ quantity: '3', unitPrice: '0.10' })],
      [cash('0.30')],
      totals({ subtotal: '0.31', grandTotal: '0.30', paidTotal: '0.30' }),
    );
    expect(r).toEqual({
      ok: false,
      errors: [expect.stringContaining('totals.subtotal')],
    });
  });

  it('requires payments to cover exactly the grand total (no credit sales in the MVP)', () => {
    const under = computeSale(
      [line({ quantity: '1', unitPrice: '100' })],
      [cash('90')],
      totals({ subtotal: '100', grandTotal: '100', paidTotal: '90' }),
    );
    expect(under.ok).toBe(false);
    const shortTender = computeSale(
      [line({ quantity: '1', unitPrice: '100' })],
      [cash('100', '50')],
      totals({
        subtotal: '100',
        grandTotal: '100',
        paidTotal: '100',
        changeDue: '-50',
      }),
    );
    expect(shortTender.ok).toBe(false);
  });

  it('rejects zero quantities', () => {
    const r = computeSale(
      [line({ quantity: '0', unitPrice: '10' })],
      [cash('0.01')],
      totals({}),
    );
    expect(r.ok).toBe(false);
  });
});

describe('computeSale with udhaar (M4)', () => {
  const t = (grand: string, change = '0') => ({
    subtotal: grand,
    discountTotal: '0',
    taxTotal: '0',
    grandTotal: grand,
    paidTotal: grand,
    changeDue: change,
  });
  it('accepts part cash, part udhaar; change only from cash', () => {
    const r = computeSale(
      [{ quantity: '2', unitPrice: '250', discountAmount: '0' }],
      [
        { method: 'cash', amount: '200', tendered: '300' },
        { method: 'udhaar', amount: '300', tendered: '300' },
      ],
      t('500', '100'),
    );
    expect(r.ok).toBe(true);
  });
  it('rejects udhaar with tendered different from amount', () => {
    const r = computeSale(
      [{ quantity: '1', unitPrice: '100', discountAmount: '0' }],
      [{ method: 'udhaar', amount: '100', tendered: '150' }],
      t('100', '50'),
    );
    expect(r.ok).toBe(false);
  });
});
