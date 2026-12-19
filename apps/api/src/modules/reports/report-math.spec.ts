import { average, changePct, pctOf } from './report-math.js';

describe('report maths', () => {
  it('changePct', () => {
    expect(changePct(11200n, 10000n)).toBe('12.0');
    expect(changePct(9000n, 10000n)).toBe('-10.0');
    expect(changePct(10005n, 10000n)).toBe('0.1'); // 0.05 → 0.1 half-up
    expect(changePct(100n, 0n)).toBeNull();
  });
  it('pctOf and average', () => {
    expect(pctOf(2500n, 10000n)).toBe('25.0');
    expect(pctOf(1n, 3n)).toBe('33.3');
    expect(pctOf(1n, 0n)).toBeNull();
    expect(average(100000n, 3)).toBe('333.33');
    expect(average(5n, 2)).toBe('0.03');
    expect(average(0n, 0)).toBe('0.00');
  });
});
