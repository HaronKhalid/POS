import { useQuery } from '@tanstack/react-query';
import { useMemo } from 'react';
import { ALL_BRANCHES, useShop } from '../auth/session';
import { DEFAULT_TZ } from './dates';

/** Shared, cached shop-level queries. Query keys always start with the organization id. */

export function useOrganization() {
  const { shop, orgId } = useShop();
  return useQuery({ queryKey: [orgId, 'organization'], queryFn: () => shop.organization(), staleTime: 5 * 60_000 });
}

/** The shop timezone (defaults to Asia/Karachi until the organization has loaded). */
export function useTz(): string {
  return useOrganization().data?.timezone ?? DEFAULT_TZ;
}

export function useBranches() {
  const { shop, orgId } = useShop();
  return useQuery({ queryKey: [orgId, 'branches'], queryFn: () => shop.branches(), staleTime: 5 * 60_000 });
}

/** The branch that stock screens use: the selected one, or the first active one when "All branches". */
export function useStockBranch(): { branchId: string | undefined; isFallback: boolean; name: string | undefined } {
  const { branchId } = useShop();
  const branches = useBranches().data;
  return useMemo(() => {
    const active = (branches ?? []).filter((b) => b.status === 'active');
    if (branchId !== ALL_BRANCHES) {
      return { branchId, isFallback: false, name: branches?.find((b) => b.id === branchId)?.name };
    }
    const first = active[0];
    return { branchId: first?.id, isFallback: true, name: first?.name };
  }, [branchId, branches]);
}

export function useMembers(enabled = true) {
  const { shop, orgId, perms } = useShop();
  return useQuery({
    queryKey: [orgId, 'members'],
    queryFn: () => shop.members(),
    enabled: enabled && perms.has('employees.manage'),
    staleTime: 60_000,
  });
}

export function useCategories() {
  const { shop, orgId, perms } = useShop();
  return useQuery({
    queryKey: [orgId, 'categories'],
    queryFn: () => shop.categories(),
    enabled: perms.has('products.view'),
    staleTime: 60_000,
  });
}

/** userId → name, from the members list when the caller may read it. */
export function useNameByUserId(): Map<string, string> {
  const members = useMembers().data;
  return useMemo(() => new Map((members ?? []).map((m) => [m.userId, m.fullName])), [members]);
}

/** A client-generated UUID for idempotent writes. */
export function newId(): string {
  return crypto.randomUUID();
}
