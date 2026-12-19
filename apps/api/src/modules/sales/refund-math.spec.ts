import { planRefund, splitRefund, type RefundableLine } from './refund-math.js';

const line = (l: Partial<RefundableLine>): RefundableLine => ({
  lineNo: 1,
  productId: 'p1',
  unit: 'piece',
  quantity: '3.000',
  lineTotal: '100.00',
  refundedQuantity: '0.000',
  refundedAmount: '0.00',
  unitCost: '20.0000',
  ...l,
});

describe('planRefund', () => {
  it('refunds everything left when no lines are given', () => {
    const r = planRefund([
      line({}),
      line({ lineNo: 2, quantity: '1.000', lineTotal: '50.00' }),
    ]);
    expect(r.ok && r.lines.map((l) => [l.quantity, l.amount])).toEqual([
      ['3.000', '100.00'],
      ['1.000', '50.00'],
    ]);
    expect(r.ok && r.totalPaisa).toBe(15000n);
  });

  it('prorates half-up and gives the last unit the exact remainder', () => {
    // 100.00 for 3: 33.333… → 33.33, then 33.33, then the last unit gets 33.34.
    const first = planRefund([line({})], [{ lineNo: 1, quantity: '1' }]);
    expect(first.ok && first.lines[0].amount).toBe('33.33');
    const second = planRefund(
      [line({ refundedQuantity: '1.000', refundedAmount: '33.33' })],
      [{ lineNo: 1, quantity: '1' }],
    );
    expect(second.ok && second.lines[0].amount).toBe('33.33');
    const last = planRefund(
      [line({ refundedQuantity: '2.000', refundedAmount: '66.66' })],
      [{ lineNo: 1, quantity: '1' }],
    );
    expect(last.ok && last.lines[0]).toMatchObject({
      amount: '33.34',
      completesLine: true,
    });
  });

  it('rounds .5 paisa up', () => {
    // 0.05 for 2 → 0.025 → 0.03
    const r = planRefund(
      [line({ quantity: '2.000', lineTotal: '0.05' })],
      [{ lineNo: 1, quantity: '1' }],
    );
    expect(r.ok && r.lines[0].amount).toBe('0.03');
  });

  it('never gives back more than is left of the line', () => {
    // 0.03 for 6: every unit rounds to 0.01; after three, nothing is left.
    const r = planRefund(
      [
        line({
          quantity: '6.000',
          lineTotal: '0.03',
          refundedQuantity: '3.000',
          refundedAmount: '0.03',
        }),
      ],
      [{ lineNo: 1, quantity: '1' }],
    );
    expect(r.ok && r.lines[0].amount).toBe('0.00');
  });

  it('handles decimal quantities', () => {
    // 1.5 kg of a 2.5 kg line worth 400.00 → 240.00
    const r = planRefund(
      [line({ unit: 'kg', quantity: '2.500', lineTotal: '400.00' })],
      [{ lineNo: 1, quantity: '1.5' }],
    );
    expect(r.ok && r.lines[0].amount).toBe('240.00');
  });

  it('rejects bad requests', () => {
    const lines = [line({})];
    for (const req of [
      [{ lineNo: 9, quantity: '1' }],
      [{ lineNo: 1, quantity: '4' }],
      [{ lineNo: 1, quantity: '0.5' }],
      [{ lineNo: 1, quantity: '0' }],
      [
        { lineNo: 1, quantity: '1' },
        { lineNo: 1, quantity: '1' },
      ],
    ])
      expect(planRefund(lines, req).ok).toBe(false);
    expect(
      planRefund([
        line({ refundedQuantity: '3.000', refundedAmount: '100.00' }),
      ]).ok,
    ).toBe(false);
  });
});

describe('splitRefund (udhaar first)', () => {
  it('reduces the khata before giving cash', () => {
    expect(splitRefund(30000n, 20000n, 0n)).toEqual({
      udhaar: 20000n,
      cash: 10000n,
    });
    expect(splitRefund(5000n, 20000n, 0n)).toEqual({ udhaar: 5000n, cash: 0n });
    expect(splitRefund(5000n, 20000n, 20000n)).toEqual({
      udhaar: 0n,
      cash: 5000n,
    });
    expect(splitRefund(5000n, 0n, 0n)).toEqual({ udhaar: 0n, cash: 5000n });
  });
});
