import { Body, Controller, Get, Param, Patch, Post } from '@nestjs/common';
import { z } from 'zod';
import {
  CurrentMember,
  Member,
  RequirePermission,
} from '../../access/access.decorators.js';
import type { MemberContext } from '../../access/member-context.js';
import { moneySchema } from '../../common/decimal.js';
import {
  nameSchema,
  personPhoneSchema,
  phoneSchema,
} from '../auth/auth.schemas.js';
import { OrganizationsService } from './organizations.service.js';

const atLeastOne = (v: object) => Object.keys(v).length > 0;

const updateOrgSchema = z
  .strictObject({
    name: nameSchema,
    /** Printed on receipts. */
    address: z.string().trim().min(1).max(300).nullable(),
    phone: personPhoneSchema.nullable(),
    receiptFooter: z.string().trim().max(200),
    /** "5" or "7.5": a share of the bill, 0–100. */
    cashierDiscountLimitPct: moneySchema.refine(
      (v) => Number.parseInt(v, 10) < 100 || v === '100.00',
      'Must be between 0 and 100',
    ),
  })
  .partial()
  .refine(atLeastOne, 'Nothing to update');
const createBranchSchema = z.strictObject({
  name: nameSchema,
  address: z.string().trim().max(300).nullable().optional(),
  phone: phoneSchema.nullable().optional(),
});
const updateBranchSchema = z
  .strictObject({
    name: nameSchema,
    address: z.string().trim().max(300).nullable(),
    phone: phoneSchema.nullable(),
    status: z.enum(['active', 'archived']),
  })
  .partial()
  .refine(atLeastOne, 'Nothing to update');
const uuid = z.uuid();

@Controller('organizations/:organizationId')
export class OrganizationsController {
  constructor(private readonly orgs: OrganizationsService) {}

  @Get()
  @Member()
  get(@CurrentMember() member: MemberContext) {
    return this.orgs.get(member);
  }

  @Patch()
  @RequirePermission('organization.settings.manage')
  update(
    @CurrentMember() member: MemberContext,
    @Body({ schema: updateOrgSchema }) body: z.infer<typeof updateOrgSchema>,
  ) {
    return this.orgs.update(member, body);
  }

  /** The branches the caller can access. */
  @Get('branches')
  @Member()
  listBranches(@CurrentMember() member: MemberContext) {
    return this.orgs.listBranches(member);
  }

  @Post('branches')
  @RequirePermission('branches.manage')
  createBranch(
    @CurrentMember() member: MemberContext,
    @Body({ schema: createBranchSchema })
    body: z.infer<typeof createBranchSchema>,
  ) {
    return this.orgs.createBranch(member, body);
  }

  @Patch('branches/:branchId')
  @RequirePermission('branches.manage')
  updateBranch(
    @CurrentMember() member: MemberContext,
    @Param('branchId', { schema: uuid }) branchId: string,
    @Body({ schema: updateBranchSchema })
    body: z.infer<typeof updateBranchSchema>,
  ) {
    return this.orgs.updateBranch(member, branchId, body);
  }
}
