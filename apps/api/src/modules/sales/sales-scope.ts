import { NotFoundException } from '@nestjs/common';
import { eq, inArray, sql, type SQL } from 'drizzle-orm';
import {
  canAccessBranch,
  type MemberContext,
} from '../../access/member-context.js';
import { sales } from '../../db/schema.js';

/**
 * Which sales a member may see (sales and reports alike): all branches (`sales.view_all`), their
 * branches (`sales.view_branch`), or only their own. A branch outside their scope is a 404.
 */
export function salesScope(member: MemberContext, branchId?: string): SQL[] {
  const conds: SQL[] = [eq(sales.organizationId, member.organizationId)];
  if (branchId) {
    if (!canAccessBranch(member, branchId))
      throw new NotFoundException('Branch not found');
    conds.push(eq(sales.branchId, branchId));
  }
  if (member.permissions.has('sales.view_all')) return conds;
  if (member.permissions.has('sales.view_branch')) {
    if (!member.allBranches) {
      conds.push(
        member.branchIds.length > 0
          ? inArray(sales.branchId, [...member.branchIds])
          : sql`false`,
      );
    }
    return conds;
  }
  conds.push(eq(sales.cashierUserId, member.userId));
  return conds;
}
