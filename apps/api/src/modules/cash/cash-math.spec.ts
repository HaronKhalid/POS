import { cashBookMath, denominationsTotal } from './cash-math.js';

const zero = {
  opening: 0n,
  cashSales: 0n,
  udhaarReceivedCash: 0n,
  udhaarGivenCash: 0n,
  ownerAdded: 0n,
  otherIn: 0n,
  expenses: 0n,
  supplierPayments: 0n,
  ownerDrawings: 0n,
  otherOut: 0n,
  cashRefunds: 0n,
};

describe('cashBookMath', () => {
  it('opening + in − out, with refunds as money out (the contract example, in paisa)', () => {
    const r = cashBookMath({
      ...zero,
      opening: 500000n,
      cashSales: 4006000n,
      udhaarReceivedCash: 350000n,
      expenses: 225000n,
      supplierPayments: 500000n,
      cashRefunds: 31500n,
    });
    expect(r.moneyIn).toBe(4356000n); // 43560.00
    expect(r.moneyOut).toBe(756500n); // 7565.00
    expect(r.expected).toBe(4099500n); // 40995.00 (the contract's 41310.00 forgot the refund)
  });

  it('counts owner cash and cash lent on udhaar', () => {
    const r = cashBookMath({
      ...zero,
      ownerAdded: 100000n,
      otherIn: 5000n,
      ownerDrawings: 20000n,
      otherOut: 1000n,
      udhaarGivenCash: 30000n,
    });
    expect(r.expected).toBe(54000n);
  });
});

describe('denominationsTotal', () => {
  it('adds notes and coins', () => {
    expect(
      denominationsTotal({ '5000': 6, '1000': 9, '10': 3, coins: '7.50' }),
    ).toBe((30000n + 9000n + 30n) * 100n + 750n);
    expect(denominationsTotal({})).toBe(0n);
  });
});
