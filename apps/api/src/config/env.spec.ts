import { validateEnv } from './env.js';

const base = {
  DATABASE_URL: 'postgresql://u:p@localhost:5432/db',
  JWT_ACCESS_SECRET: 'x'.repeat(32),
};

describe('validateEnv', () => {
  it('accepts a valid configuration and applies defaults', () => {
    const env = validateEnv(base);
    expect(env.ACCESS_TOKEN_TTL).toBe('15m');
    expect(env.PORT).toBe(3000);
  });

  it('rejects a short JWT secret', () => {
    expect(() => validateEnv({ ...base, JWT_ACCESS_SECRET: 'short' })).toThrow(
      /JWT_ACCESS_SECRET/,
    );
  });

  it('rejects the .env.example placeholder in production only', () => {
    const placeholder = {
      ...base,
      JWT_ACCESS_SECRET:
        'replace-me-with-a-generated-secret-of-at-least-32-bytes',
    };
    expect(() =>
      validateEnv({ ...placeholder, NODE_ENV: 'production' }),
    ).toThrow(/placeholder/);
    expect(() =>
      validateEnv({ ...placeholder, NODE_ENV: 'development' }),
    ).not.toThrow();
  });
});
