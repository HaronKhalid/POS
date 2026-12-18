import { randomBytes } from 'node:crypto';
import pg from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';

const DEFAULT_URL = 'postgresql://dtpos:dtpos_local_only@localhost:5432/dtpos';

/**
 * A fresh PostgreSQL database per test file, with the real migrations applied.
 * Needs a reachable server: `pnpm db:up` locally, a service container in CI.
 */
export async function createTestDatabase(): Promise<{
  url: string;
  drop: () => Promise<void>;
}> {
  const base =
    process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL ?? DEFAULT_URL;
  const name = `dtpos_test_${randomBytes(6).toString('hex')}`;

  const admin = new pg.Client({ connectionString: base });
  await admin.connect();
  await admin.query(`create database ${name}`);
  await admin.end();

  const url = new URL(base);
  url.pathname = `/${name}`;
  const db = drizzle({ connection: { connectionString: url.toString() } });
  await migrate(db, { migrationsFolder: './drizzle' });
  await db.$client.end();

  return {
    url: url.toString(),
    drop: async () => {
      const client = new pg.Client({ connectionString: base });
      await client.connect();
      await client.query(`drop database if exists ${name} with (force)`);
      await client.end();
    },
  };
}
