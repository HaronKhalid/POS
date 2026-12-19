import {
  bearer,
  createTestApp,
  registerOwner,
  type TestApp,
} from './support/test-app.js';

const ALLOWED = 'https://app.dtpos.example';

describe('Phone + PIN and web sessions (e2e)', () => {
  let t: TestApp;
  let owner: Awaited<ReturnType<typeof registerOwner>>;
  let deviceKey: string;
  let secondBranchMember: string;

  const org = (p: string) => `/api/v1/organizations/${owner.orgId}${p}`;
  const pinLogin = (body: object) =>
    t
      .http()
      .post('/api/v1/auth/pin-login')
      .set('x-device-key', deviceKey)
      .send(body);
  const cookieOf = (res: { headers: Record<string, unknown> }) =>
    ((res.headers['set-cookie'] as string[] | undefined) ?? []).find((c) =>
      c.startsWith('dtpos_rt='),
    );

  beforeAll(async () => {
    process.env.WEB_ORIGINS = `${ALLOWED}, http://localhost:5173`;
    t = await createTestApp();
    owner = await registerOwner(t, 'webauth');
    const dev = await t
      .http()
      .post(org('/devices'))
      .set(bearer(owner.accessToken))
      .send({ branchId: owner.mainBranchId, name: 'Till' })
      .expect(201);
    deviceKey = dev.body.deviceKey;
    await t
      .http()
      .post(org('/members'))
      .set(bearer(owner.accessToken))
      .send({
        fullName: 'Phone Cashier',
        roleKey: 'cashier',
        pin: '1234',
        phone: '0300 1234567',
        branchIds: [owner.mainBranchId],
      })
      .expect(201);
    const b2 = await t
      .http()
      .post(org('/branches'))
      .set(bearer(owner.accessToken))
      .send({ name: 'Second' })
      .expect(201);
    const m2 = await t
      .http()
      .post(org('/members'))
      .set(bearer(owner.accessToken))
      .send({
        fullName: 'Other Branch',
        roleKey: 'cashier',
        pin: '5678',
        phone: '03007654321',
        branchIds: [b2.body.id],
      })
      .expect(201);
    secondBranchMember = m2.body.membershipId;
  });
  afterAll(async () => {
    delete process.env.WEB_ORIGINS;
    await t.close();
  });

  describe('phone + PIN', () => {
    it('signs in with the phone in any common format', async () => {
      for (const phone of ['03001234567', '3001234567', '+92 300 1234567']) {
        const res = await pinLogin({ phone, pin: '1234' }).expect(200);
        expect(res.body.accessToken).toBeTruthy();
      }
    });

    it('unknown phone, malformed phone, wrong PIN and wrong branch all look the same', async () => {
      const bodies = [
        { phone: '03009999999', pin: '1234' },
        { phone: 'not a phone', pin: '1234' },
        { phone: '03001234567', pin: '0000' },
        { phone: '03007654321', pin: '5678' }, // right PIN, other branch
      ];
      for (const body of bodies) {
        const res = await pinLogin(body).expect(401);
        expect(res.body.error.message).toBe('Invalid phone or PIN');
      }
      expect(secondBranchMember).toBeTruthy();
    });

    it('locks after five wrong PINs, as before', async () => {
      await t
        .http()
        .post(org('/members'))
        .set(bearer(owner.accessToken))
        .send({
          fullName: 'Lock Me',
          roleKey: 'cashier',
          pin: '1111',
          phone: '03111111111',
          branchIds: [owner.mainBranchId],
        })
        .expect(201);
      for (let i = 0; i < 5; i++)
        await pinLogin({ phone: '03111111111', pin: '9999' }).expect(401);
      await pinLogin({ phone: '03111111111', pin: '1111' }).expect(429);
    });

    it('a phone is unique among the shop’s active members', async () => {
      const res = await t
        .http()
        .post(org('/members'))
        .set(bearer(owner.accessToken))
        .send({
          fullName: 'Copycat',
          roleKey: 'cashier',
          pin: '2222',
          phone: '+923001234567',
          branchIds: [owner.mainBranchId],
        })
        .expect(409);
      expect(res.body.error.code).toBe('CONFLICT');
      await t
        .http()
        .post(org('/members'))
        .set(bearer(owner.accessToken))
        .send({
          fullName: 'Bad phone',
          roleKey: 'cashier',
          pin: '2222',
          phone: '12',
          branchIds: [owner.mainBranchId],
        })
        .expect(400);
    });
  });

  describe('web cookie session', () => {
    it('logs in with an HttpOnly, Secure, SameSite=Strict cookie scoped to /api/v1/auth/web', async () => {
      const res = await t
        .http()
        .post('/api/v1/auth/web/login')
        .send({ email: owner.email, password: owner.password })
        .expect(200);
      expect(Object.keys(res.body).sort()).toEqual([
        'accessToken',
        'expiresIn',
      ]);
      const cookie = cookieOf(res)!;
      expect(cookie).toMatch(/HttpOnly/);
      expect(cookie).toMatch(/Secure/);
      expect(cookie).toMatch(/SameSite=Strict/);
      expect(cookie).toMatch(/Path=\/api\/v1\/auth\/web/);
      expect(cookie).toMatch(/Max-Age=2592000/); // 30 days
      await t
        .http()
        .post('/api/v1/auth/web/login')
        .send({ email: owner.email, password: 'wrong password' })
        .expect(401);
    });

    it('refresh needs the CSRF header, rotates the cookie, and refuses a spent one', async () => {
      const login = await t
        .http()
        .post('/api/v1/auth/web/login')
        .send({ email: owner.email, password: owner.password })
        .expect(200);
      const first = cookieOf(login)!.split(';')[0];

      await t
        .http()
        .post('/api/v1/auth/web/refresh')
        .set('cookie', first)
        .expect(403);
      const r = await t
        .http()
        .post('/api/v1/auth/web/refresh')
        .set('cookie', first)
        .set('x-requested-with', 'dtpos-web')
        .expect(200);
      const second = cookieOf(r)!.split(';')[0];
      expect(second).not.toBe(first);
      await t
        .http()
        .get('/api/v1/auth/me')
        .set(bearer(r.body.accessToken))
        .expect(200);

      // Reusing the spent cookie is theft: 401 and the family is revoked.
      const reuse = await t
        .http()
        .post('/api/v1/auth/web/refresh')
        .set('cookie', first)
        .set('x-requested-with', 'dtpos-web')
        .expect(401);
      expect(cookieOf(reuse)).toMatch(/dtpos_rt=;/);
      await t
        .http()
        .post('/api/v1/auth/web/refresh')
        .set('cookie', second)
        .set('x-requested-with', 'dtpos-web')
        .expect(401);
      await t
        .http()
        .post('/api/v1/auth/web/refresh')
        .set('x-requested-with', 'dtpos-web')
        .expect(401);
    });

    it('logout revokes the session and clears the cookie', async () => {
      const login = await t
        .http()
        .post('/api/v1/auth/web/login')
        .send({ email: owner.email, password: owner.password })
        .expect(200);
      const cookie = cookieOf(login)!.split(';')[0];
      const out = await t
        .http()
        .post('/api/v1/auth/web/logout')
        .set('cookie', cookie)
        .expect(204);
      expect(cookieOf(out)).toMatch(/dtpos_rt=;/);
      await t
        .http()
        .post('/api/v1/auth/web/refresh')
        .set('cookie', cookie)
        .set('x-requested-with', 'dtpos-web')
        .expect(401);
      await t.http().post('/api/v1/auth/web/logout').expect(204);
    });
  });

  describe('CORS', () => {
    it('allows only listed origins, with credentials', async () => {
      const ok = await t
        .http()
        .options('/api/v1/auth/web/refresh')
        .set('origin', ALLOWED)
        .set('access-control-request-method', 'POST')
        .set('access-control-request-headers', 'x-requested-with');
      expect(ok.headers['access-control-allow-origin']).toBe(ALLOWED);
      expect(ok.headers['access-control-allow-credentials']).toBe('true');

      const evil = await t
        .http()
        .options('/api/v1/auth/web/refresh')
        .set('origin', 'https://evil.example')
        .set('access-control-request-method', 'POST');
      expect(evil.headers['access-control-allow-origin']).toBeUndefined();

      const get = await t
        .http()
        .get('/api/v1/health')
        .set('origin', 'https://evil.example');
      expect(get.headers['access-control-allow-origin']).toBeUndefined();
    });
  });
});
