import type { Request } from 'express';
import { durationMs, readCookie } from './web-session.js';

describe('web session helpers', () => {
  it('parses durations', () => {
    expect(durationMs('30d')).toBe(30 * 86_400_000);
    expect(durationMs('15m')).toBe(900_000);
    expect(durationMs('3600')).toBe(3_600_000);
    expect(() => durationMs('soon')).toThrow();
  });

  it('reads one cookie', () => {
    const req = { headers: { cookie: 'a=1; dtpos_rt=abc%2Bdef; b=2' } };
    expect(readCookie(req as unknown as Request, 'dtpos_rt')).toBe('abc+def');
    expect(readCookie(req as unknown as Request, 'missing')).toBeUndefined();
    expect(
      readCookie({ headers: {} } as unknown as Request, 'dtpos_rt'),
    ).toBeUndefined();
  });
});
