/**
 * Permission keys (scratchpad §5.6). The API checks these keys, never role names.
 * Synced into the `permissions` table at startup by RbacSeeder.
 */
export const PERMISSIONS = {
  'sales.create': 'Create sales at the counter',
  'sales.view_own': 'View own sales',
  'sales.discount': 'Give discounts at checkout',
  'sales.view_branch': 'View all sales of assigned branches',
  'sales.view_all': 'View sales of every branch',
  'sales.void': 'Void a sale',
  'sales.refund': 'Refund a sale',
  'products.view': 'View products',
  'products.create': 'Create products',
  'products.update': 'Edit products',
  'prices.update': 'Change selling prices',
  'inventory.view': 'View stock levels',
  'inventory.adjust': 'Adjust stock',
  'purchases.manage': 'Manage purchases and suppliers',
  'customers.manage': 'Manage customers',
  'expenses.manage': 'Manage expenses',
  'reports.view_sales': 'View sales reports',
  'reports.view_profit': 'View profit reports',
  'employees.invite': 'Add employees',
  'employees.manage': 'Change or disable employees',
  'devices.manage': 'Register and revoke checkout devices',
  'branches.manage': 'Create and edit branches',
  'subscription.manage': 'Manage the subscription',
  'organization.settings.manage': 'Change shop settings',
} as const;

export type PermissionKey = keyof typeof PERMISSIONS;
export const ALL_PERMISSIONS = Object.keys(PERMISSIONS) as PermissionKey[];

export type SystemRoleKey = 'owner' | 'manager' | 'cashier';

export const SYSTEM_ROLES: Record<
  SystemRoleKey,
  { name: string; permissions: PermissionKey[] }
> = {
  owner: { name: 'Owner', permissions: ALL_PERMISSIONS },
  manager: {
    name: 'Manager',
    permissions: [
      'sales.create',
      'sales.view_own',
      'sales.view_branch',
      'sales.discount',
      'sales.void',
      'sales.refund',
      'products.view',
      'products.create',
      'products.update',
      'prices.update',
      'inventory.view',
      'inventory.adjust',
      'purchases.manage',
      'customers.manage',
      'expenses.manage',
      'reports.view_sales',
      'employees.invite',
      'employees.manage',
      'devices.manage',
    ],
  },
  cashier: {
    name: 'Cashier',
    permissions: [
      'sales.create',
      'sales.view_own',
      'products.view',
      'inventory.view',
    ],
  },
};

/** Roles an employee may be given through the API. Ownership is never assignable. */
export const ASSIGNABLE_ROLES = ['manager', 'cashier'] as const;
export type AssignableRoleKey = (typeof ASSIGNABLE_ROLES)[number];

/** `a` is a strict subset of `b`: the rule that stops anyone managing an equal or a superior. */
export function isStrictSubset(
  a: Iterable<string>,
  b: ReadonlySet<string>,
): boolean {
  const setA = new Set(a);
  if (setA.size >= b.size) return false;
  for (const key of setA) if (!b.has(key)) return false;
  return true;
}
