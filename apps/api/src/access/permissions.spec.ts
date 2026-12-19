import {
  ALL_PERMISSIONS,
  ASSIGNABLE_ROLES,
  SYSTEM_ROLES,
  isStrictSubset,
} from './permissions.js';

describe('permissions', () => {
  it('isStrictSubset', () => {
    const owner = new Set(['a', 'b', 'c']);
    expect(isStrictSubset(['a', 'b'], owner)).toBe(true);
    expect(isStrictSubset(['a', 'b', 'c'], owner)).toBe(false); // equal is not strict
    expect(isStrictSubset(['a', 'x'], owner)).toBe(false);
    expect(isStrictSubset([], owner)).toBe(true);
  });

  it('owner > manager > cashier, strictly', () => {
    const owner = new Set<string>(SYSTEM_ROLES.owner.permissions);
    const manager = new Set<string>(SYSTEM_ROLES.manager.permissions);
    expect(isStrictSubset(SYSTEM_ROLES.manager.permissions, owner)).toBe(true);
    expect(isStrictSubset(SYSTEM_ROLES.cashier.permissions, manager)).toBe(
      true,
    );
    expect(isStrictSubset(SYSTEM_ROLES.manager.permissions, manager)).toBe(
      false,
    );
  });

  it('owner-only powers stay with the owner', () => {
    for (const key of [
      'subscription.manage',
      'organization.settings.manage',
      'branches.manage',
      'reports.view_profit',
      'customers.adjust',
    ] as const) {
      expect(SYSTEM_ROLES.manager.permissions).not.toContain(key);
      expect(SYSTEM_ROLES.cashier.permissions).not.toContain(key);
    }
  });

  it('M4 keys: cashiers keep customers and the counter drawer, managers close the day', () => {
    expect(SYSTEM_ROLES.cashier.permissions).toEqual(
      expect.arrayContaining([
        'customers.view',
        'customers.manage',
        'cash.record_counter',
      ]),
    );
    for (const key of [
      'cash.view',
      'cash.record',
      'cash.close',
      'customers.credit_limit',
      'sales.refund',
      'sales.void',
      'sales.discount_unlimited',
    ] as const) {
      expect(SYSTEM_ROLES.cashier.permissions).not.toContain(key);
      expect(SYSTEM_ROLES.manager.permissions).toContain(key);
    }
  });

  it('role permissions are known keys, and owner is not assignable', () => {
    for (const role of Object.values(SYSTEM_ROLES)) {
      for (const key of role.permissions)
        expect(ALL_PERMISSIONS).toContain(key);
    }
    expect(ASSIGNABLE_ROLES).not.toContain('owner');
  });
});
