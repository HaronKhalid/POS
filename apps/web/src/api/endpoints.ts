import { toApiError, type ApiClient } from './client';
import type {
  AdjustmentInput,
  AdjustmentResult,
  Branch,
  BranchInput,
  Category,
  CreateMemberInput,
  DashboardReport,
  Device,
  InventorySummary,
  MeResponse,
  Member,
  MovementPage,
  Organization,
  OrganizationPatch,
  Product,
  ProductInput,
  ProductPage,
  ProductPatch,
  RefundInput,
  RegisterInput,
  Role,
  SaleDetail,
  SalePage,
  SalesSummary,
  SalesReport,
  SalesReportQuery,
  StockBalance,
  TokenResponse,
  UpdateMemberInput,
} from './types';

const enc = encodeURIComponent;

/**
 * Typed endpoint wrappers. Shop routes live under /organizations/:organizationId.
 * Reports and refunds (m4-contract §6, §8) are assumed to be under the same prefix, like every
 * other bearer route that reads shop data (see docs/web.md, "Assumptions").
 */
export function endpoints(api: ApiClient) {
  return {
    register: (input: RegisterInput) =>
      api.postPublic<TokenResponse & { refreshToken: string }>('/auth/register', input),
    me: () => api.get<MeResponse>('/auth/me'),
    shop: (orgId: string) => shopEndpoints(api, `/organizations/${enc(orgId)}`),
  };
}

export type Endpoints = ReturnType<typeof endpoints>;
export type ShopApi = ReturnType<typeof shopEndpoints>;

function shopEndpoints(api: ApiClient, base: string) {
  return {
    // organization + branches
    organization: () => api.get<Organization>(base),
    updateOrganization: (patch: OrganizationPatch) => api.patch<Organization>(base, patch),
    branches: () => api.get<Branch[]>(`${base}/branches`),
    createBranch: (input: BranchInput) => api.post<Branch>(`${base}/branches`, input),
    updateBranch: (id: string, input: Partial<BranchInput>) =>
      api.patch<Branch>(`${base}/branches/${enc(id)}`, input),
    devices: () => api.get<Device[]>(`${base}/devices`),

    // staff
    roles: () => api.get<Role[]>(`${base}/roles`),
    members: () => api.get<Member[]>(`${base}/members`),
    createMember: (input: CreateMemberInput) => api.post<Member>(`${base}/members`, input),
    updateMember: (id: string, input: UpdateMemberInput) =>
      api.patch<Member>(`${base}/members/${enc(id)}`, input),

    // catalogue
    products: (q: { q?: string; categoryId?: string; status?: string; limit?: number; cursor?: string }) =>
      api.get<ProductPage>(`${base}/products`, q),
    product: (id: string) => api.get<Product>(`${base}/products/${enc(id)}`),
    createProduct: (input: ProductInput) => api.post<Product>(`${base}/products`, input),
    updateProduct: (id: string, patch: ProductPatch) =>
      api.patch<Product>(`${base}/products/${enc(id)}`, patch),
    categories: () => api.get<Category[]>(`${base}/categories`),
    createCategory: (name: string) => api.post<Category>(`${base}/categories`, { name }),
    updateCategory: (id: string, patch: { name?: string; status?: 'active' | 'archived' }) =>
      api.patch<Category>(`${base}/categories/${enc(id)}`, patch),

    // stock
    inventory: (branchId: string, lowOnly = false) =>
      api.get<StockBalance[]>(`${base}/inventory`, { branchId, lowOnly: lowOnly ? 'true' : undefined }),
    movements: (q: { branchId: string; productId?: string; before?: string; limit?: number }) =>
      api.get<MovementPage>(`${base}/inventory/movements`, q),
    adjust: (input: AdjustmentInput) => api.post<AdjustmentResult>(`${base}/inventory/adjustments`, input),
    inventorySummary: (branchId?: string) =>
      api.get<InventorySummary>(`${base}/inventory/summary`, { branchId }),

    // sales
    sales: (q: { branchId?: string; from?: string; to?: string; flagged?: boolean; limit?: number; before?: string }) =>
      api.get<SalePage>(`${base}/sales`, q),
    salesSummary: (q: { branchId?: string; from: string; to: string }) =>
      api.get<SalesSummary>(`${base}/sales/summary`, q),
    sale: (id: string) => api.get<SaleDetail>(`${base}/sales/${enc(id)}`),
    refund: (id: string, input: RefundInput) => api.post<SaleDetail>(`${base}/sales/${enc(id)}/refund`, input),

    // reports
    dashboard: (q: { branchId?: string; date: string }) => api.get<DashboardReport>(`${base}/reports/dashboard`, q),
    salesReport: (q: SalesReportQuery) =>
      api.get<SalesReport>(`${base}/reports/sales`, { ...q }),
    /** The CSV export, fetched with the bearer token (never a token in the URL). */
    salesCsv: async (q: SalesReportQuery): Promise<Blob> => {
      const res = await api.fetchAuthed(`${base}/reports/sales.csv`, {
        method: 'GET',
        query: { ...q },
        headers: { Accept: 'text/csv' },
      });
      if (!res.ok) throw await toApiError(res);
      return res.blob();
    },
  };
}
