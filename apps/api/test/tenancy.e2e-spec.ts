import {
  bearer,
  createTestApp,
  registerOwner,
  type TestApp,
} from './support/test-app.js';

/** Scratchpad §30: every tenant-scoped resource is checked from another tenant. */
describe('Tenant isolation (e2e)', () => {
  let t: TestApp;
  let a!: Awaited<ReturnType<typeof registerOwner>>;
  let b!: Awaited<ReturnType<typeof registerOwner>>;
  let deviceA: string;
  let memberA: string;

  beforeAll(async () => {
    t = await createTestApp();
    a = await registerOwner(t, 'tenant-a');
    b = await registerOwner(t, 'tenant-b');
    const dev = await t
      .http()
      .post(`/api/v1/organizations/${a.orgId}/devices`)
      .set(bearer(a.accessToken))
      .send({ branchId: a.mainBranchId, name: 'Counter' })
      .expect(201);
    deviceA = dev.body.device.id;
    const mem = await t
      .http()
      .post(`/api/v1/organizations/${a.orgId}/members`)
      .set(bearer(a.accessToken))
      .send({
        fullName: 'Cashier A',
        roleKey: 'cashier',
        pin: '1234',
        branchIds: [a.mainBranchId],
      })
      .expect(201);
    memberA = mem.body.membershipId;
  });
  afterAll(async () => {
    await t.close();
  });

  const cases: [string, string, () => string, (() => object)?][] = [
    ['GET', 'organization', () => `/api/v1/organizations/${a.orgId}`],
    [
      'PATCH',
      'organization',
      () => `/api/v1/organizations/${a.orgId}`,
      () => ({ name: 'Hacked' }),
    ],
    ['GET', 'branches', () => `/api/v1/organizations/${a.orgId}/branches`],
    [
      'POST',
      'branches',
      () => `/api/v1/organizations/${a.orgId}/branches`,
      () => ({ name: 'Evil branch' }),
    ],
    [
      'PATCH',
      'branch',
      () => `/api/v1/organizations/${a.orgId}/branches/${a.mainBranchId}`,
      () => ({ name: 'Hacked' }),
    ],
    ['GET', 'members', () => `/api/v1/organizations/${a.orgId}/members`],
    [
      'POST',
      'members',
      () => `/api/v1/organizations/${a.orgId}/members`,
      () => ({
        fullName: 'Spy',
        roleKey: 'cashier',
        pin: '1111',
        allBranches: true,
      }),
    ],
    [
      'PATCH',
      'member',
      () => `/api/v1/organizations/${a.orgId}/members/${memberA}`,
      () => ({ status: 'disabled' }),
    ],
    ['GET', 'roles', () => `/api/v1/organizations/${a.orgId}/roles`],
    ['GET', 'devices', () => `/api/v1/organizations/${a.orgId}/devices`],
    [
      'POST',
      'device revoke',
      () => `/api/v1/organizations/${a.orgId}/devices/${deviceA}/revoke`,
    ],
    [
      'POST',
      'devices',
      () => `/api/v1/organizations/${a.orgId}/devices`,
      () => ({ branchId: a.mainBranchId, name: 'x' }),
    ],
  ];

  it.each(cases)(
    'owner of shop B cannot %s shop A %s (404)',
    async (method, _what, path, body) => {
      const req = t
        .http()
        [method.toLowerCase() as 'get'](path())
        .set(bearer(b.accessToken));
      const res = await (body ? req.send(body()) : req);
      expect(res.status).toBe(404);
    },
  );

  it("shop A's data is unchanged after the attempts", async () => {
    const org = await t
      .http()
      .get(`/api/v1/organizations/${a.orgId}`)
      .set(bearer(a.accessToken))
      .expect(200);
    expect(org.body.name).toBe('tenant-a store');
    const branches = await t
      .http()
      .get(`/api/v1/organizations/${a.orgId}/branches`)
      .set(bearer(a.accessToken))
      .expect(200);
    expect(branches.body).toHaveLength(1);
    const members = await t
      .http()
      .get(`/api/v1/organizations/${a.orgId}/members`)
      .set(bearer(a.accessToken))
      .expect(200);
    expect(
      members.body.find(
        (m: { membershipId: string }) => m.membershipId === memberA,
      ).status,
    ).toBe('active');
  });

  it("shop B cannot address shop A's branch or member through its own organization", async () => {
    await t
      .http()
      .patch(`/api/v1/organizations/${b.orgId}/branches/${a.mainBranchId}`)
      .set(bearer(b.accessToken))
      .send({ name: 'Hacked' })
      .expect(404);
    await t
      .http()
      .patch(`/api/v1/organizations/${b.orgId}/members/${memberA}`)
      .set(bearer(b.accessToken))
      .send({ status: 'disabled' })
      .expect(404);
    await t
      .http()
      .post(`/api/v1/organizations/${b.orgId}/devices`)
      .set(bearer(b.accessToken))
      .send({ branchId: a.mainBranchId, name: 'x' })
      .expect(404);
    await t
      .http()
      .post(`/api/v1/organizations/${b.orgId}/devices/${deviceA}/revoke`)
      .set(bearer(b.accessToken))
      .expect(404);
    await t
      .http()
      .post(`/api/v1/organizations/${b.orgId}/members`)
      .set(bearer(b.accessToken))
      .send({
        fullName: 'X',
        roleKey: 'cashier',
        pin: '1234',
        branchIds: [a.mainBranchId],
      })
      .expect(400);
  });

  it("shop B's device cannot sign in shop A's employee", async () => {
    const devB = await t
      .http()
      .post(`/api/v1/organizations/${b.orgId}/devices`)
      .set(bearer(b.accessToken))
      .send({ branchId: b.mainBranchId, name: 'B counter' })
      .expect(201);
    await t
      .http()
      .post('/api/v1/auth/pin-login')
      .set('x-device-key', devB.body.deviceKey)
      .send({ membershipId: memberA, pin: '1234' })
      .expect(401);
  });

  it('a malformed organization id is 404, not 500', async () => {
    await t
      .http()
      .get('/api/v1/organizations/not-a-uuid')
      .set(bearer(a.accessToken))
      .expect(404);
  });
});
