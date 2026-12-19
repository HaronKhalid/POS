import { parseTrustProxy } from './app.setup.js';
import { validateEnv } from './config/env.js';

const base = {
  DATABASE_URL: 'postgresql://u:p@localhost:5432/db',
  JWT_ACCESS_SECRET: 'x'.repeat(32),
};

describe('trust proxy (security finding SEC-05)', () => {
  it('trusts nobody by default, so X-Forwarded-For cannot pick the rate-limit bucket', () => {
    expect(parseTrustProxy(undefined)).toBe(false);
    expect(parseTrustProxy('false')).toBe(false);
  });

  it('accepts a hop count or named proxies', () => {
    expect(parseTrustProxy('1')).toBe(1);
    expect(parseTrustProxy('loopback')).toBe('loopback');
    expect(parseTrustProxy('10.0.0.0/8, 127.0.0.1')).toBe(
      '10.0.0.0/8, 127.0.0.1',
    );
  });

  it('refuses TRUST_PROXY=true at startup', () => {
    expect(() => validateEnv({ ...base, TRUST_PROXY: 'true' })).toThrow(
      /TRUST_PROXY/,
    );
    expect(validateEnv({ ...base, TRUST_PROXY: 'loopback' }).TRUST_PROXY).toBe(
      'loopback',
    );
  });
});
