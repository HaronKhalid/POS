/**
 * Response and request shapes used by the web portal. Sources:
 * - docs/api/identity.md, catalog.md, sales-inventory.md (existing server, Milestones 1–3)
 * - docs/api/m4-contract.md (Milestone 4: web session, refunds, reports, settings)
 * Money and quantities are decimal strings. Optional `?` fields are permission-gated by the server.
 */

/** Decimal money string, e.g. "48750.00". */
export type Money = string;
/** Decimal quantity string, e.g. "1.250". */
export type Quantity = string;
/** ISO-8601 datetime. */
export type IsoDateTime = string;
/** YYYY-MM-DD in the shop's timezone. */
export type IsoDate = string;

export interface ApiErrorBody {
  error: { code: string; message: string; requestId?: string; details?: unknown };
}

// ---------------------------------------------------------------- auth / identity

export interface TokenResponse {
  accessToken: string;
  /** Seconds until the access token expires. */
  expiresIn: number;
}

export interface RegisterInput {
  fullName: string;
  email: string;
  password: string;
  phone?: string;
  shopName: string;
  branchName?: string;
}

export interface AppUser {
  id: string;
  email: string | null;
  fullName: string;
  phone: string | null;
}

export interface Membership {
  membershipId: string;
  organization: { id: string; name: string };
  role: { key: string; name: string };
  permissions: string[];
  allBranches: boolean;
  branchIds: string[];
  hasPin: boolean;
}

export interface MeResponse {
  user: AppUser;
  memberships: Membership[];
}

// ---------------------------------------------------------------- organization / branches

export interface Organization {
  id: string;
  name: string;
  currencyCode: string;
  timezone: string;
  status: string;
  createdAt: IsoDateTime;
  // M4 §9 (absent until the backend ships them)
  address?: string | null;
  phone?: string | null;
  receiptFooter?: string;
  cashierDiscountLimitPct?: string | number;
}

export interface OrganizationPatch {
  name?: string;
  address?: string | null;
  phone?: string | null;
  receiptFooter?: string;
  cashierDiscountLimitPct?: string;
}

export interface Branch {
  id: string;
  code: number;
  name: string;
  address: string | null;
  phone: string | null;
  status: 'active' | 'archived';
  createdAt: IsoDateTime;
}

export interface BranchInput {
  name: string;
  address?: string | null;
  phone?: string | null;
  status?: 'active' | 'archived';
}

export interface Device {
  id: string;
  branchId: string;
  code: number;
  name: string;
  lastSeenAt: IsoDateTime | null;
  revokedAt: IsoDateTime | null;
  createdAt: IsoDateTime;
}

// ---------------------------------------------------------------- staff

export interface Role {
  key: string;
  name: string;
  permissions: string[];
  assignable: boolean;
}

export interface Member {
  membershipId: string;
  userId: string;
  fullName: string;
  email: string | null;
  phone: string | null;
  roleKey: string;
  status: 'active' | 'disabled';
  allBranches: boolean;
  hasPin: boolean;
  pinLocked: boolean;
  branchIds: string[];
  createdAt: IsoDateTime;
}

export interface CreateMemberInput {
  fullName: string;
  phone?: string;
  roleKey: 'manager' | 'cashier';
  pin: string;
  allBranches?: boolean;
  branchIds?: string[];
}

export interface UpdateMemberInput {
  fullName?: string;
  phone?: string | null;
  roleKey?: 'manager' | 'cashier';
  status?: 'active' | 'disabled';
  pin?: string;
  allBranches?: boolean;
  branchIds?: string[];
}

// ---------------------------------------------------------------- catalogue

export const UNITS = ['piece', 'pack', 'dozen', 'carton', 'kg', 'g', 'litre', 'ml', 'metre'] as const;
export type Unit = (typeof UNITS)[number];
export const WHOLE_UNITS: readonly Unit[] = ['piece', 'pack', 'dozen', 'carton'];
export const DECIMAL_UNITS: readonly Unit[] = ['kg', 'g', 'litre', 'ml', 'metre'];

export interface Product {
  id: string;
  name: string;
  sku: string | null;
  categoryId: string | null;
  unit: Unit;
  decimalQuantity: boolean;
  sellingPrice: Money;
  wholesalePrice: Money | null;
  /** Only for members with purchases.manage or reports.view_profit. */
  purchaseCost?: Money | null;
  minStock: Quantity | null;
  status: 'active' | 'archived';
  version: number;
  barcodes: string[];
  syncSeq: number;
  updatedAt: IsoDateTime;
}

export interface ProductPage {
  items: Product[];
  nextCursor: string | null;
}

export interface ProductInput {
  name: string;
  unit: Unit;
  sellingPrice: Money;
  sku?: string;
  categoryId?: string;
  purchaseCost?: Money;
  wholesalePrice?: Money;
  minStock?: Quantity;
  barcodes?: string[];
}

export interface ProductPatch {
  version?: number;
  name?: string;
  sku?: string | null;
  categoryId?: string | null;
  unit?: Unit;
  sellingPrice?: Money;
  purchaseCost?: Money | null;
  wholesalePrice?: Money | null;
  minStock?: Quantity | null;
  status?: 'active' | 'archived';
  barcodes?: string[];
}

export interface Category {
  id: string;
  name: string;
  status: 'active' | 'archived';
  syncSeq: number;
}

// ---------------------------------------------------------------- stock

export interface StockBalance {
  productId: string;
  name: string;
  unit: Unit;
  status: 'active' | 'archived';
  minStock: Quantity | null;
  quantity: Quantity;
  low: boolean;
  avgCost?: string | null;
}

export type MovementType =
  | 'opening'
  | 'purchase'
  | 'sale'
  | 'adjustment'
  | 'damage'
  | 'expiry'
  | 'loss'
  | 'return';

export interface StockMovement {
  id: string;
  productId: string;
  productName: string;
  type: MovementType;
  quantityDelta: Quantity;
  quantityAfter: Quantity;
  unitCost?: string | null;
  sourceType: 'sale' | 'adjustment' | string;
  sourceId: string;
  reason: string | null;
  actorUserId: string | null;
  createdAt: IsoDateTime;
}

export interface MovementPage {
  items: StockMovement[];
  nextBefore: string | null;
}

export type AdjustmentType = 'opening' | 'purchase' | 'adjustment' | 'damage' | 'expiry' | 'loss';

export interface AdjustmentInput {
  clientOperationId: string;
  branchId: string;
  note?: string;
  items: {
    productId: string;
    type: AdjustmentType;
    quantity: Quantity;
    unitCost?: Money;
    reason?: string;
  }[];
}

export interface AdjustmentResult {
  adjustmentId: string;
  duplicate?: boolean;
  items: { productId: string; quantityAfter: Quantity }[];
}

/** M4 §8 */
export interface InventorySummary {
  stockValueAtCost?: Money;
  low: number;
  out: number;
}

// ---------------------------------------------------------------- sales

export type SaleStatus = 'completed' | 'voided' | 'refunded' | 'partially_refunded';

export interface SaleListItem {
  id: string;
  receiptNumber: string;
  branchId: string;
  deviceId: string;
  cashierUserId: string;
  status: SaleStatus;
  grandTotal: Money;
  flags: string[];
  soldAt: IsoDateTime;
  receivedAt: IsoDateTime;
  /** Proposed in docs/web.md "Contract changes"; rendered when present. */
  cashierName?: string;
  paymentLabel?: string;
  itemCount?: number;
}

export interface SalePage {
  items: SaleListItem[];
  nextBefore: string | null;
}

export interface SalesSummary {
  count: number;
  grandTotal: Money;
  discountTotal: Money;
  cash: Money;
  flagged: number;
}

export interface SaleLine {
  id: string;
  lineNo: number;
  productId: string;
  productName: string;
  sku: string | null;
  barcode: string | null;
  unit: string;
  quantity: Quantity;
  unitPrice: Money;
  catalogPrice: Money;
  unitCost?: string | null;
  amountEntered: Money | null;
  subtotal: Money;
  discountAmount: Money;
  taxAmount: Money;
  lineTotal: Money;
}

export interface SalePayment {
  method: 'cash' | 'udhaar' | string;
  amount: Money;
  tendered: Money;
  customerId?: string;
}

export interface SaleRefund {
  id: string;
  kind: 'refund' | 'void';
  amount: Money;
  reason: string;
  byName: string;
  at: IsoDateTime;
}

export interface SaleDetail {
  id: string;
  branchId: string;
  deviceId: string;
  clientTransactionId: string;
  receiptNumber: string;
  cashierMembershipId: string;
  cashierUserId: string;
  status: SaleStatus;
  currencyCode: string;
  subtotal: Money;
  discountTotal: Money;
  taxTotal: Money;
  grandTotal: Money;
  paidTotal: Money;
  changeDue: Money;
  flags: string[];
  soldAt: IsoDateTime;
  receivedAt: IsoDateTime;
  items: SaleLine[];
  payments: SalePayment[];
  /** M4 §6 */
  refunds?: SaleRefund[];
  cashierName?: string;
}

export interface RefundInput {
  clientOperationId: string;
  reason: string;
  kind: 'refund' | 'void';
  items?: { lineNo: number; quantity: Quantity }[];
}

// ---------------------------------------------------------------- reports (M4 §8)

export interface DashboardReport {
  netSales: Money;
  bills: number;
  avgBill: Money;
  discounts: Money;
  refunds: { count: number; amount: Money };
  voids: number;
  grossProfit?: Money;
  compare: { label: string; netSalesChangePct: string | null };
  cashInDrawer: Money;
  udhaarToCollect: { amount: Money; customers: number };
  last7Days: { date: IsoDate; netSales: Money }[];
  lowStock: { low: number; out: number; names: string[] };
  topProducts: { productId: string; name: string; quantity: Quantity; unit: string; netSales: Money }[];
  recentSales: {
    id: string;
    receiptNumber: string;
    soldAt: IsoDateTime;
    cashierName: string;
    paymentLabel: 'Cash' | 'Udhaar' | 'Mixed' | string;
    status: SaleStatus;
    total: Money;
  }[];
  salespeople: { userId: string; name: string; bills: number; netSales: Money }[];
  devices: { deviceId: string; name: string; lastSeenAt: IsoDateTime | null; pendingHint: string | null }[];
}

export interface SalesReport {
  grossSales: Money;
  discounts: Money;
  returns: { amount: Money; count: number };
  netSales: Money;
  bills: number;
  avgBill: Money;
  grossProfit?: Money;
  grossMarginPct?: string;
  compare: { netSalesChangePct: string | null };
  perDay: { date: IsoDate; netSales: Money }[];
  busiestWeekday: string | null;
  byCategory: { categoryId: string | null; name: string; netSales: Money }[];
  byHour: { hour: number; avgNetSales: Money }[];
  cashVsUdhaar: { cash: Money; udhaar: Money };
  topProducts: {
    productId: string;
    name: string;
    quantity: Quantity;
    unit: string;
    netSales: Money;
    grossProfit?: Money;
  }[];
  bySalesperson: {
    userId: string;
    name: string;
    role: string;
    bills: number;
    netSales: Money;
    avgBill: Money;
    discounts: Money;
    voids: number;
  }[];
}

export interface SalesReportQuery {
  from: IsoDateTime;
  to: IsoDateTime;
  branchId?: string;
  cashierUserId?: string;
  categoryId?: string;
}
