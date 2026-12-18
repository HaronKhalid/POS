import { existsSync } from 'node:fs';
import { defineConfig } from 'drizzle-kit';

// Local dev: read the repo-root .env (CI and production pass real environment variables).
if (!process.env.DATABASE_URL && existsSync('../../.env')) process.loadEnvFile('../../.env');

export default defineConfig({
  dialect: 'postgresql',
  schema: './src/db/schema.ts',
  out: './drizzle',
  dbCredentials: {
    url: process.env.DATABASE_URL ?? 'postgresql://dtpos:dtpos_local_only@localhost:5432/dtpos',
  },
});
