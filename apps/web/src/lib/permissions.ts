/** Permission keys the web portal checks (the server enforces them anyway; this only hides UI). */
export type Permission =
  | 'sales.create'
  | 'sales.view_own'
  | 'sales.discount'
  | 'sales.view_branch'
  | 'sales.view_all'
  | 'sales.void'
  | 'sales.refund'
  | 'products.view'
  | 'products.create'
  | 'products.update'
  | 'prices.update'
  | 'inventory.view'
  | 'inventory.adjust'
  | 'purchases.manage'
  | 'customers.view'
  | 'customers.manage'
  | 'customers.credit_limit'
  | 'cash.view'
  | 'cash.record'
  | 'cash.record_counter'
  | 'cash.close'
  | 'expenses.manage'
  | 'reports.view_sales'
  | 'reports.view_profit'
  | 'employees.invite'
  | 'employees.manage'
  | 'devices.manage'
  | 'branches.manage'
  | 'subscription.manage'
  | 'organization.settings.manage';

export type PermissionSet = ReadonlySet<string>;

export const can = (perms: PermissionSet, p: Permission): boolean => perms.has(p);
export const canAny = (perms: PermissionSet, ...ps: Permission[]): boolean => ps.some((p) => perms.has(p));

export interface NavItem {
  path: string;
  label: string;
  icon: IconName;
  /** Shown when the member has any of these. */
  anyOf: Permission[];
}

export type IconName =
  | 'dashboard'
  | 'receipt'
  | 'chart'
  | 'box'
  | 'people'
  | 'printer'
  | 'settings'
  | 'card';

export const NAV: NavItem[] = [
  { path: '/dashboard', label: 'Dashboard', icon: 'dashboard', anyOf: ['reports.view_sales'] },
  { path: '/sales', label: 'Sales', icon: 'receipt', anyOf: ['sales.view_own', 'sales.view_branch', 'sales.view_all'] },
  { path: '/analysis', label: 'Sales analysis', icon: 'chart', anyOf: ['reports.view_sales'] },
  { path: '/products', label: 'Products and stock', icon: 'box', anyOf: ['products.view', 'inventory.view'] },
  { path: '/employees', label: 'Employees', icon: 'people', anyOf: ['employees.manage', 'employees.invite'] },
  { path: '/receipts', label: 'Printers and receipts', icon: 'printer', anyOf: ['organization.settings.manage', 'devices.manage'] },
  { path: '/settings', label: 'Shop settings', icon: 'settings', anyOf: ['organization.settings.manage', 'branches.manage'] },
  { path: '/subscription', label: 'Subscription', icon: 'card', anyOf: ['subscription.manage'] },
];

export const visibleNav = (perms: PermissionSet): NavItem[] =>
  NAV.filter((n) => n.anyOf.some((p) => perms.has(p)));

/**
 * The "What each role can do" matrix (web design page 5): friendly rows, each mapped to the
 * permission keys that grant it. A role "can" when it holds any of the keys.
 */
export const ROLE_CAPABILITIES: { label: string; keys: Permission[] }[] = [
  { label: 'Make sales at the counter', keys: ['sales.create'] },
  { label: 'Give discounts', keys: ['sales.discount'] },
  { label: 'Refund or void a sale', keys: ['sales.refund', 'sales.void'] },
  { label: 'Add and edit products', keys: ['products.create', 'products.update'] },
  { label: 'Change prices', keys: ['prices.update'] },
  { label: 'Adjust stock and record purchases', keys: ['inventory.adjust', 'purchases.manage'] },
  { label: 'Manage customers and udhaar', keys: ['customers.manage'] },
  { label: 'See sales reports', keys: ['reports.view_sales'] },
  { label: 'See profit and cost', keys: ['reports.view_profit'] },
  { label: 'Add and manage employees', keys: ['employees.invite', 'employees.manage'] },
  { label: 'Register phones (devices)', keys: ['devices.manage'] },
  { label: 'Shop settings, branches and subscription', keys: ['organization.settings.manage', 'branches.manage', 'subscription.manage'] },
];

export const roleCan = (rolePermissions: readonly string[], keys: readonly string[]): boolean =>
  keys.some((k) => rolePermissions.includes(k));
