import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { and, asc, desc, eq, inArray } from 'drizzle-orm';
import {
  assertBranchAccess,
  type MemberContext,
} from '../../access/member-context.js';
import type { Database } from '../../db/database.js';
import { branches, organizations } from '../../db/schema.js';
import { AuditService } from '../audit/audit.service.js';

const MAX_BRANCH_CODE = 99;

const orgColumns = {
  id: organizations.id,
  name: organizations.name,
  currencyCode: organizations.currencyCode,
  timezone: organizations.timezone,
  address: organizations.address,
  phone: organizations.phone,
  receiptFooter: organizations.receiptFooter,
  cashierDiscountLimitPct: organizations.cashierDiscountLimitPct,
  status: organizations.status,
  createdAt: organizations.createdAt,
};
const branchColumns = {
  id: branches.id,
  code: branches.code,
  name: branches.name,
  address: branches.address,
  phone: branches.phone,
  status: branches.status,
  createdAt: branches.createdAt,
};

export interface BranchInput {
  name: string;
  address?: string | null;
  phone?: string | null;
}

@Injectable()
export class OrganizationsService {
  constructor(
    @InjectDrizzle() private readonly db: Database,
    private readonly audit: AuditService,
  ) {}

  async get(member: MemberContext) {
    const [org] = await this.db
      .select(orgColumns)
      .from(organizations)
      .where(eq(organizations.id, member.organizationId));
    return org;
  }

  async update(
    member: MemberContext,
    changes: {
      name?: string;
      address?: string | null;
      phone?: string | null;
      receiptFooter?: string;
      cashierDiscountLimitPct?: string;
    },
  ) {
    return this.db.transaction(async (tx) => {
      const [org] = await tx
        .update(organizations)
        .set({ ...changes, updatedAt: new Date() })
        .where(eq(organizations.id, member.organizationId))
        .returning(orgColumns);
      await this.audit.record(
        {
          organizationId: member.organizationId,
          actorUserId: member.userId,
          action: 'organization.updated',
          entityType: 'organization',
          entityId: member.organizationId,
          metadata: { fields: Object.keys(changes), changes },
        },
        tx,
      );
      return org;
    });
  }

  async listBranches(member: MemberContext) {
    if (!member.allBranches && member.branchIds.length === 0) return [];
    return this.db
      .select(branchColumns)
      .from(branches)
      .where(
        and(
          eq(branches.organizationId, member.organizationId),
          member.allBranches
            ? undefined
            : inArray(branches.id, [...member.branchIds]),
        ),
      )
      .orderBy(asc(branches.code));
  }

  async createBranch(member: MemberContext, input: BranchInput) {
    return this.db.transaction(async (tx) => {
      // Lock the organization row: serialises branch code assignment.
      await tx
        .select({ id: organizations.id })
        .from(organizations)
        .where(eq(organizations.id, member.organizationId))
        .for('update');
      const [last] = await tx
        .select({ code: branches.code })
        .from(branches)
        .where(eq(branches.organizationId, member.organizationId))
        .orderBy(desc(branches.code))
        .limit(1);
      const code = (last?.code ?? 0) + 1;
      if (code > MAX_BRANCH_CODE)
        throw new ConflictException('Branch limit reached');

      const [branch] = await tx
        .insert(branches)
        .values({ organizationId: member.organizationId, code, ...input })
        .returning(branchColumns);
      await this.audit.record(
        {
          organizationId: member.organizationId,
          actorUserId: member.userId,
          action: 'branch.created',
          entityType: 'branch',
          entityId: branch.id,
          metadata: { code, name: branch.name },
        },
        tx,
      );
      return branch;
    });
  }

  async updateBranch(
    member: MemberContext,
    branchId: string,
    changes: Partial<BranchInput> & { status?: 'active' | 'archived' },
  ) {
    assertBranchAccess(member, branchId);
    return this.db.transaction(async (tx) => {
      const [branch] = await tx
        .update(branches)
        .set({ ...changes, updatedAt: new Date() })
        .where(
          and(
            eq(branches.id, branchId),
            eq(branches.organizationId, member.organizationId),
          ),
        )
        .returning(branchColumns);
      if (!branch) throw new NotFoundException('Branch not found');
      await this.audit.record(
        {
          organizationId: member.organizationId,
          actorUserId: member.userId,
          action: 'branch.updated',
          entityType: 'branch',
          entityId: branchId,
          metadata: { fields: Object.keys(changes) },
        },
        tx,
      );
      return branch;
    });
  }
}
