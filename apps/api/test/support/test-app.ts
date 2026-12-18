import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { PasswordHasher } from '@nestjs/authentication';
import { ThrottlerGuard } from '@nestjs/throttler';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { configureApp } from '../../src/app.setup.js';
import { createTestDatabase } from './test-db.js';

export interface TestApp {
  app: INestApplication<App>;
  http: () => ReturnType<typeof request>;
  close: () => Promise<void>;
}

/** The real AppModule on a fresh database, with cheap password hashing and no rate limit. */
export async function createTestApp(): Promise<TestApp> {
  const db = await createTestDatabase();
  process.env.NODE_ENV = 'test';
  process.env.DATABASE_URL = db.url;
  process.env.JWT_ACCESS_SECRET =
    'test-only-secret-0123456789abcdef0123456789abcdef';

  const { AppModule } = await import('../../src/app.module.js');
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(PasswordHasher)
    .useValue(new PasswordHasher({ logN: 10 }))
    .overrideProvider(ThrottlerGuard)
    .useValue({ canActivate: () => true })
    .compile();
  const app = moduleRef.createNestApplication<INestApplication<App>>({
    logger: ['error', 'warn'],
  });
  configureApp(app);
  await app.init();

  return {
    app,
    http: () => request(app.getHttpServer()),
    close: async () => {
      await app.close();
      await db.drop();
    },
  };
}

export const bearer = (token: string) => ({ authorization: `Bearer ${token}` });

let counter = 0;
/** Registers an owner with a fresh shop; returns tokens and ids. */
export async function registerOwner(t: TestApp, label = 'shop') {
  counter += 1;
  const email = `${label}-${counter}-${Date.now()}@example.test`;
  const password = 'correct horse battery';
  const reg = await t
    .http()
    .post('/api/v1/auth/register')
    .send({
      fullName: `${label} owner`,
      email,
      password,
      shopName: `${label} store`,
    })
    .expect(201);
  const me = await t
    .http()
    .get('/api/v1/auth/me')
    .set(bearer(reg.body.accessToken))
    .expect(200);
  const membership = me.body.memberships[0];
  const branches = await t
    .http()
    .get(`/api/v1/organizations/${membership.organization.id}/branches`)
    .set(bearer(reg.body.accessToken))
    .expect(200);
  return {
    email,
    password,
    accessToken: reg.body.accessToken as string,
    refreshToken: reg.body.refreshToken as string,
    userId: me.body.user.id as string,
    orgId: membership.organization.id as string,
    membershipId: membership.membershipId as string,
    mainBranchId: branches.body[0].id as string,
  };
}
