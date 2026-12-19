import { describe, expect, it } from 'vitest';
import { ROLE_CAPABILITIES, roleCan, visibleNav } from './permissions';

const OWNER = new Set([
  'sales.view_own', 'sales.view_all', 'reports.view_sales', 'reports.view_profit', 'products.view', 'inventory.view',
  'employees.manage', 'employees.invite', 'organization.settings.manage', 'branches.manage', 'devices.manage', 'subscription.manage',
]);
const MANAGER = new Set(['sales.view_own', 'sales.view_branch', 'reports.view_sales', 'products.view', 'inventory.view', 'employees.manage', 'employees.invite', 'devices.manage']);
const CASHIER = new Set(['sales.create', 'sales.view_own', 'products.view', 'inventory.view']);

describe('permission gating of navigation', () => {
  it('owner sees every section', () => {
    expect(visibleNav(OWNER).map((n) => n.label)).toEqual([
      'Dashboard', 'Sales', 'Sales analysis', 'Products and stock', 'Employees', 'Printers and receipts', 'Shop settings', 'Subscription',
    ]);
  });
  it('manager has no shop settings or subscription', () => {
    const labels = visibleNav(MANAGER).map((n) => n.label);
    expect(labels).toContain('Employees');
    expect(labels).toContain('Printers and receipts'); // devices.manage
    expect(labels).not.toContain('Shop settings');
    expect(labels).not.toContain('Subscription');
  });
  it('cashier sees only sales and products', () => {
    expect(visibleNav(CASHIER).map((n) => n.label)).toEqual(['Sales', 'Products and stock']);
  });
  it('role matrix maps permission keys to rows', () => {
    const profit = ROLE_CAPABILITIES.find((c) => c.label === 'See profit and cost')!;
    expect(roleCan([...OWNER], profit.keys)).toBe(true);
    expect(roleCan([...MANAGER], profit.keys)).toBe(false);
  });
});
