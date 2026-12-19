import {
  bearer,
  createTestApp,
  registerOwner,
  type TestApp,
} from './support/test-app.js';

describe('Staff, devices and PIN sign-in (e2e)', () => {
  let t: TestApp;
  let owner: Awaited<ReturnType<typeof registerOwner>>;
  let branch2: string;
  let deviceKey: string;
  let deviceId: string;
  let branch2DeviceKey: string;

  const org = (path = '') => `/api/v1/organizations/${owner.orgId}${path}`;
  const pinLogin = (key: string, membershipId: string, pin: string) =>
    t
      .http()
      .post('/api/v1/auth/pin-login')
      .set('x-device-key', key)
      .send({ membershipId, pin });
  const addMember = (token: string, body: object) =>
    t.http().post(org('/members')).set(bearer(token)).send(body);

  beforeAll(async () => {
    t = await createTestApp();
    owner = await registerOwner(t, 'staff');
    const b2 = await t
      .http()
      .post(org('/branches'))
      .set(bearer(owner.accessToken))
      .send({ name: 'Second' })
      .expect(201);
    expect(b2.body.code).toBe(2);
    branch2 = b2.body.id;

    const dev = await t
      .http()
      .post(org('/devices'))
      .set(bearer(owner.accessToken))
      .send({ branchId: owner.mainBranchId, name: 'Main counter' })
      .expect(201);
    expect(dev.body.device.code).toBe(1);
    expect(dev.body.deviceKey).toMatch(/^dtd_/);
    deviceKey = dev.body.deviceKey;
    deviceId = dev.body.device.id;

    const dev2 = await t
      .http()
      .post(org('/devices'))
      .set(bearer(owner.accessToken))
      .send({ branchId: branch2, name: 'Second counter' })
      .expect(201);
    branch2DeviceKey = dev2.body.deviceKey;
  });
  afterAll(async () => {
    await t.close();
  });

  describe('devices', () => {
    it('device codes increase per branch', async () => {
      const d = await t
        .http()
        .post(org('/devices'))
        .set(bearer(owner.accessToken))
        .send({ branchId: owner.mainBranchId, name: 'Spare' })
        .expect(201);
      expect(d.body.device.code).toBe(2);
    });

    it('the device key identifies shop and branch; a bad key is 401', async () => {
      const me = await t
        .http()
        .get('/api/v1/device')
        .set('x-device-key', deviceKey)
        .expect(200);
      expect(me.body.branch).toEqual(
        expect.objectContaining({ id: owner.mainBranchId, code: 1 }),
      );
      expect(me.body.organization.currencyCode).toBe('PKR');

      await t.http().get('/api/v1/device').expect(401);
      await t
        .http()
        .get('/api/v1/device')
        .set(
          'x-device-key',
          deviceKey.slice(0, -1) + (deviceKey.endsWith('A') ? 'B' : 'A'),
        )
        .expect(401);
      await t
        .http()
        .get('/api/v1/device')
        .set('x-device-key', 'garbage')
        .expect(401);
    });

    it('the device list never returns key hashes', async () => {
      const list = await t
        .http()
        .get(org('/devices'))
        .set(bearer(owner.accessToken))
        .expect(200);
      expect(JSON.stringify(list.body)).not.toContain('keyHash');
    });
  });

  describe('cashier PIN sign-in', () => {
    let cashierId: string;

    beforeAll(async () => {
      const c = await addMember(owner.accessToken, {
        fullName: 'Ali Cashier',
        roleKey: 'cashier',
        pin: '4321',
        branchIds: [owner.mainBranchId],
      }).expect(201);
      cashierId = c.body.membershipId;
    });

    it('lists the cashier on the main-branch device but not on the second branch device', async () => {
      const main = await t
        .http()
        .get('/api/v1/device/staff')
        .set('x-device-key', deviceKey)
        .expect(200);
      expect(main.body.map((s: { fullName: string }) => s.fullName)).toContain(
        'Ali Cashier',
      );
      expect(JSON.stringify(main.body)).not.toContain('pinHash');
      const second = await t
        .http()
        .get('/api/v1/device/staff')
        .set('x-device-key', branch2DeviceKey)
        .expect(200);
      expect(
        second.body.map((s: { fullName: string }) => s.fullName),
      ).not.toContain('Ali Cashier');
    });

    it('signs in with the right PIN and gets cashier permissions only', async () => {
      const res = await pinLogin(deviceKey, cashierId, '4321').expect(200);
      const token = res.body.accessToken;
      const me = await t
        .http()
        .get('/api/v1/auth/me')
        .set(bearer(token))
        .expect(200);
      expect(me.body.memberships[0].role.key).toBe('cashier');
      expect(me.body.memberships[0].permissions).toEqual([
        'cash.record_counter',
        'customers.manage',
        'customers.view',
        'inventory.view',
        'products.view',
        'sales.create',
        'sales.view_own',
      ]);

      // Cashier sees only their branch, and cannot do owner things.
      const branches = await t
        .http()
        .get(org('/branches'))
        .set(bearer(token))
        .expect(200);
      expect(branches.body.map((b: { id: string }) => b.id)).toEqual([
        owner.mainBranchId,
      ]);
      await t.http().get(org('/members')).set(bearer(token)).expect(403);
      await addMember(token, {
        fullName: 'X',
        roleKey: 'cashier',
        pin: '1111',
        branchIds: [owner.mainBranchId],
      }).expect(403);
      await t
        .http()
        .patch(org())
        .set(bearer(token))
        .send({ name: 'Mine now' })
        .expect(403);
      await t
        .http()
        .post(org('/devices'))
        .set(bearer(token))
        .send({ branchId: owner.mainBranchId, name: 'x' })
        .expect(403);
    });

    it('cannot sign in on a device of a branch they are not assigned to', async () => {
      await pinLogin(branch2DeviceKey, cashierId, '4321').expect(401);
    });

    it('locks the PIN after 5 wrong attempts, even for the right PIN', async () => {
      const c = await addMember(owner.accessToken, {
        fullName: 'Lock Test',
        roleKey: 'cashier',
        pin: '2468',
        branchIds: [owner.mainBranchId],
      }).expect(201);
      for (let i = 0; i < 5; i++)
        await pinLogin(deviceKey, c.body.membershipId, '0000').expect(401);
      const locked = await pinLogin(
        deviceKey,
        c.body.membershipId,
        '2468',
      ).expect(429);
      expect(locked.body.error.code).toBe('RATE_LIMITED');

      // Owner resets the PIN: unlocks.
      await t
        .http()
        .patch(org(`/members/${c.body.membershipId}`))
        .set(bearer(owner.accessToken))
        .send({ pin: '1357' })
        .expect(204);
      await pinLogin(deviceKey, c.body.membershipId, '1357').expect(200);
    });

    it('a revoked device can no longer sign anyone in', async () => {
      const d = await t
        .http()
        .post(org('/devices'))
        .set(bearer(owner.accessToken))
        .send({ branchId: owner.mainBranchId, name: 'Lost phone' })
        .expect(201);
      await pinLogin(d.body.deviceKey, cashierId, '4321').expect(200);
      await t
        .http()
        .post(org(`/devices/${d.body.device.id}/revoke`))
        .set(bearer(owner.accessToken))
        .expect(204);
      await pinLogin(d.body.deviceKey, cashierId, '4321').expect(401);
      await t
        .http()
        .get('/api/v1/device/staff')
        .set('x-device-key', d.body.deviceKey)
        .expect(401);
    });

    it('disabling an employee ends their access at once', async () => {
      const c = await addMember(owner.accessToken, {
        fullName: 'Leaver',
        roleKey: 'cashier',
        pin: '9753',
        branchIds: [owner.mainBranchId],
      }).expect(201);
      const signIn = await pinLogin(
        deviceKey,
        c.body.membershipId,
        '9753',
      ).expect(200);
      await t
        .http()
        .get(org())
        .set(bearer(signIn.body.accessToken))
        .expect(200);

      await t
        .http()
        .patch(org(`/members/${c.body.membershipId}`))
        .set(bearer(owner.accessToken))
        .send({ status: 'disabled' })
        .expect(204);

      await t
        .http()
        .get(org())
        .set(bearer(signIn.body.accessToken))
        .expect(404);
      await t
        .http()
        .post('/api/v1/auth/refresh')
        .send({ refreshToken: signIn.body.refreshToken })
        .expect(401);
      await pinLogin(deviceKey, c.body.membershipId, '9753').expect(401);
    });

    it('the owner can set their own PIN and switch in on the device', async () => {
      await t
        .http()
        .put(org('/me/pin'))
        .set(bearer(owner.accessToken))
        .send({ pin: '8080' })
        .expect(204);
      await pinLogin(deviceKey, owner.membershipId, '8080').expect(200);
    });

    it('device ids in other id positions are not accepted as members', async () => {
      await pinLogin(deviceKey, deviceId, '4321').expect(401);
    });
  });

  describe('privilege escalation', () => {
    let managerToken: string;
    let managerId: string;
    let cashierId: string;

    beforeAll(async () => {
      const m = await addMember(owner.accessToken, {
        fullName: 'Main Manager',
        roleKey: 'manager',
        pin: '5555',
        branchIds: [owner.mainBranchId],
      }).expect(201);
      managerId = m.body.membershipId;
      managerToken = (await pinLogin(deviceKey, managerId, '5555').expect(200))
        .body.accessToken;
    });

    it('a manager can add a cashier to their own branch', async () => {
      const c = await addMember(managerToken, {
        fullName: 'Hired by manager',
        roleKey: 'cashier',
        pin: '1212',
        branchIds: [owner.mainBranchId],
      }).expect(201);
      cashierId = c.body.membershipId;
    });

    it('a manager cannot create a manager', async () => {
      await addMember(managerToken, {
        fullName: 'X',
        roleKey: 'manager',
        pin: '1212',
        branchIds: [owner.mainBranchId],
      }).expect(403);
    });

    it('a manager cannot give access to a branch they do not have, or to all branches', async () => {
      await addMember(managerToken, {
        fullName: 'X',
        roleKey: 'cashier',
        pin: '1212',
        branchIds: [branch2],
      }).expect(403);
      await addMember(managerToken, {
        fullName: 'X',
        roleKey: 'cashier',
        pin: '1212',
        allBranches: true,
      }).expect(403);
    });

    it('nobody can assign the owner role', async () => {
      await addMember(owner.accessToken, {
        fullName: 'X',
        roleKey: 'owner',
        pin: '1212',
        allBranches: true,
      }).expect(400);
      await t
        .http()
        .patch(org(`/members/${cashierId}`))
        .set(bearer(owner.accessToken))
        .send({ roleKey: 'owner' })
        .expect(400);
    });

    it('a manager cannot change the owner, another manager, or themselves', async () => {
      await t
        .http()
        .patch(org(`/members/${owner.membershipId}`))
        .set(bearer(managerToken))
        .send({ status: 'disabled' })
        .expect(403);
      await t
        .http()
        .patch(org(`/members/${managerId}`))
        .set(bearer(managerToken))
        .send({ pin: '0000' })
        .expect(403);
      const other = await addMember(owner.accessToken, {
        fullName: 'Other Manager',
        roleKey: 'manager',
        pin: '6666',
        branchIds: [owner.mainBranchId],
      }).expect(201);
      await t
        .http()
        .patch(org(`/members/${other.body.membershipId}`))
        .set(bearer(managerToken))
        .send({ status: 'disabled' })
        .expect(403);
    });

    it('a manager cannot promote a cashier to manager', async () => {
      await t
        .http()
        .patch(org(`/members/${cashierId}`))
        .set(bearer(managerToken))
        .send({ roleKey: 'manager' })
        .expect(403);
    });

    it('a manager can manage a cashier in their branch', async () => {
      await t
        .http()
        .patch(org(`/members/${cashierId}`))
        .set(bearer(managerToken))
        .send({ fullName: 'Renamed' })
        .expect(204);
    });

    it('the owner cannot change their own access either', async () => {
      await t
        .http()
        .patch(org(`/members/${owner.membershipId}`))
        .set(bearer(owner.accessToken))
        .send({ status: 'disabled' })
        .expect(403);
    });

    it('a manager only sees their branch in the roles list as assignable cashier', async () => {
      const roles = await t
        .http()
        .get(org('/roles'))
        .set(bearer(managerToken))
        .expect(200);
      const assignable = roles.body
        .filter((r: { assignable: boolean }) => r.assignable)
        .map((r: { key: string }) => r.key);
      expect(assignable).toEqual(['cashier']);
    });

    it('every change is in the audit log', async () => {
      // Checked through the database: audit rows exist for membership updates.
      const { getDrizzleToken } = await import('@nestjs/drizzle');
      const { auditLogs } = await import('../src/db/schema.js');
      const { eq } = await import('drizzle-orm');
      const db = t.app.get(getDrizzleToken());
      const rows = await db
        .select()
        .from(auditLogs)
        .where(eq(auditLogs.organizationId, owner.orgId));
      const actions = new Set(rows.map((r: { action: string }) => r.action));
      for (const a of [
        'organization.created',
        'branch.created',
        'device.registered',
        'device.revoked',
        'membership.created',
        'membership.updated',
        'membership.pin_locked',
      ]) {
        expect(actions).toContain(a);
      }
      expect(JSON.stringify(rows)).not.toMatch(/"pin"\s*:/);
    });
  });
});
