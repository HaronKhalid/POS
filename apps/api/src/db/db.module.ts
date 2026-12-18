import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { DrizzleModule } from '@nestjs/drizzle';
import { drizzle } from 'drizzle-orm/node-postgres';
import type { Env } from '../config/env.js';

/**
 * PostgreSQL through Drizzle. Migrations are a release step (`pnpm db:migrate`),
 * not run at startup, so a bad migration never half-applies on boot.
 */
@Module({
  imports: [
    DrizzleModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService<Env, true>) => ({
        db: drizzle({
          connection: {
            connectionString: config.get('DATABASE_URL', { infer: true }),
          },
        }),
      }),
    }),
  ],
})
export class DbModule {}
