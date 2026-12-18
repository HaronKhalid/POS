import {
  bearer,
  createTestApp,
  registerOwner,
  type TestApp,
} from './support/test-app.js';

describe('Auth (e2e)', () => {
  let t: TestApp;

  beforeAll(async () => {
    t = await createTestApp();
  });
  afterAll(async () => {
    await t.close();
  });

  it('register creates shop, main branch and owner membership with every permission', async () => {
    const owner = await registerOwner(t, 'reg');
    const me = await t
      .http()
      .get('/api/v1/auth/me')
      .set(bearer(owner.accessToken))
      .expect(200);
    expect(me.body.user).toEqual({
      id: owner.userId,
      email: owner.email,
      fullName: 'reg owner',
      phone: null,
    });
    expect(me.body.user).not.toHaveProperty('passwordHash');
    const m = me.body.memberships[0];
    expect(m.role.key).toBe('owner');
    expect(m.allBranches).toBe(true);
    expect(m.permissions).toContain('subscription.manage');
    expect(m.permissions).toContain('employees.manage');

    const branches = await t
      .http()
      .get(`/api/v1/organizations/${owner.orgId}/branches`)
      .set(bearer(owner.accessToken))
      .expect(200);
    expect(branches.body).toEqual([
      expect.objectContaining({
        code: 1,
        name: 'Main Branch',
        status: 'active',
      }),
    ]);
  });

  it('rejects a duplicate email (case-insensitive) with 409', async () => {
    const owner = await registerOwner(t, 'dup');
    const res = await t
      .http()
      .post('/api/v1/auth/register')
      .send({
        fullName: 'X',
        email: owner.email.toUpperCase(),
        password: 'another password',
        shopName: 'Y',
      })
      .expect(409);
    expect(res.body.error.code).toBe('CONFLICT');
  });

  it('rejects short passwords at sign-up', async () => {
    await t
      .http()
      .post('/api/v1/auth/register')
      .send({
        fullName: 'X',
        email: 'short@example.test',
        password: 'short',
        shopName: 'Y',
      })
      .expect(400);
  });

  it('login: wrong password and unknown email get the same 401', async () => {
    const owner = await registerOwner(t, 'login');
    const wrong = await t
      .http()
      .post('/api/v1/auth/login')
      .send({ email: owner.email, password: 'wrong password' })
      .expect(401);
    const unknown = await t
      .http()
      .post('/api/v1/auth/login')
      .send({ email: 'nobody@example.test', password: 'wrong password' })
      .expect(401);
    expect(wrong.body.error.message).toBe(unknown.body.error.message);

    const ok = await t
      .http()
      .post('/api/v1/auth/login')
      .send({ email: owner.email, password: owner.password })
      .expect(200);
    expect(ok.body).toEqual(
      expect.objectContaining({
        accessToken: expect.any(String),
        refreshToken: expect.any(String),
      }),
    );
  });

  it('refresh rotates tokens; reusing a spent token revokes the family', async () => {
    const owner = await registerOwner(t, 'refresh');
    const first = await t
      .http()
      .post('/api/v1/auth/refresh')
      .send({ refreshToken: owner.refreshToken })
      .expect(200);
    expect(first.body.refreshToken).not.toBe(owner.refreshToken);

    // Replay of the spent token: theft signal.
    await t
      .http()
      .post('/api/v1/auth/refresh')
      .send({ refreshToken: owner.refreshToken })
      .expect(401);
    // The newer token from the same family no longer works either.
    await t
      .http()
      .post('/api/v1/auth/refresh')
      .send({ refreshToken: first.body.refreshToken })
      .expect(401);
  });

  it('logout revokes the refresh token', async () => {
    const owner = await registerOwner(t, 'logout');
    await t
      .http()
      .post('/api/v1/auth/logout')
      .send({ refreshToken: owner.refreshToken })
      .expect(204);
    await t
      .http()
      .post('/api/v1/auth/refresh')
      .send({ refreshToken: owner.refreshToken })
      .expect(401);
  });

  it('rejects a forged token', async () => {
    await t
      .http()
      .get('/api/v1/auth/me')
      .set(bearer('eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJ4In0.bad'))
      .expect(401);
  });
});
