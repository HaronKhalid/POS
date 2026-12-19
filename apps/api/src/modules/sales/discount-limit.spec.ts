import { discountOverLimit } from './sales.service.js';

describe('discountOverLimit (cashier limit, exact integers)', () => {
  it('compares discount ÷ subtotal with the limit percentage', () => {
    expect(discountOverLimit(5000n, 100000n, '5.00')).toBe(false); // exactly 5%
    expect(discountOverLimit(5001n, 100000n, '5.00')).toBe(true);
    expect(discountOverLimit(750n, 10000n, '7.50')).toBe(false);
    expect(discountOverLimit(751n, 10000n, '7.50')).toBe(true);
    expect(discountOverLimit(1n, 100000n, '0.00')).toBe(true);
    expect(discountOverLimit(100000n, 100000n, '100.00')).toBe(false);
  });
});
