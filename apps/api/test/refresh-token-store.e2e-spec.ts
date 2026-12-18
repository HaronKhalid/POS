import { AuthenticationStorage } from '@nestjs/authentication';
import { authenticationStoreContract } from '@nestjs/authentication/testing';
import { drizzle } from 'drizzle-orm/node-postgres';
import { PgRefreshTokenStore } from '../src/modules/auth/refresh-token.store.js';
import { createTestDatabase } from './support/test-db.js';

/** The package's own contract suite, run against PostgreSQL with concurrent cases on a pooled connection. */
describe('PgRefreshTokenStore contract', async () => {
  const testDb = await createTestDatabase();
  const db = drizzle({ connection: { connectionString: testDb.url, max: 10 } });

  afterAll(async () => {
    await db.$client.end();
    await testDb.drop();
  });

  const cases = authenticationStoreContract(
    () => ({
      refreshTokens: new PgRefreshTokenStore(db, new AuthenticationStorage()),
    }),
    { contracts: ['refreshTokens'], concurrent: true },
  );

  it.each(cases.map((c) => [c.name, c] as const))('%s', async (_name, c) => {
    await c.run();
  });
});
