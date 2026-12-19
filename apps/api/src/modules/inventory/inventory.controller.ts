import { Body, Controller, Get, Post, Query } from '@nestjs/common';
import { z } from 'zod';
import {
  CurrentMember,
  RequirePermission,
} from '../../access/access.decorators.js';
import type { MemberContext } from '../../access/member-context.js';
import { moneySchema } from '../../common/decimal.js';
import { InventoryService, type AdjustmentInput } from './inventory.service.js';

const signedQuantity = z
  .string()
  .trim()
  .regex(
    /^-?(0|[1-9]\d{0,8})(\.\d{1,3})?$/,
    'Must be a decimal string with at most 3 decimals, e.g. "-2" or "1.5"',
  );

const adjustmentSchema = z.strictObject({
  clientOperationId: z.uuid(),
  branchId: z.uuid(),
  note: z.string().trim().max(300).optional(),
  items: z
    .array(
      z.strictObject({
        productId: z.uuid(),
        type: z.enum([
          'opening',
          'purchase',
          'adjustment',
          'damage',
          'expiry',
          'loss',
        ]),
        /** Signed: positive adds stock, negative removes it. */
        quantity: signedQuantity,
        unitCost: moneySchema.optional(),
        reason: z.string().trim().max(200).optional(),
      }),
    )
    .min(1)
    .max(200),
});

const balancesSchema = z.object({
  branchId: z.uuid(),
  lowOnly: z.stringbool().default(false),
});

const summarySchema = z.object({ branchId: z.uuid().optional() });

const movementsSchema = z.object({
  branchId: z.uuid(),
  productId: z.uuid().optional(),
  before: z.uuid().optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
});

@Controller('organizations/:organizationId/inventory')
export class InventoryController {
  constructor(private readonly inventory: InventoryService) {}

  @Get()
  @RequirePermission('inventory.view')
  balances(
    @CurrentMember() member: MemberContext,
    @Query({ schema: balancesSchema }) q: z.infer<typeof balancesSchema>,
  ) {
    return this.inventory.balances(member, q.branchId, q.lowOnly);
  }

  /** `{stockValueAtCost? (reports.view_profit), low, out}` for one branch or all the caller's branches. */
  @Get('summary')
  @RequirePermission('inventory.view')
  summary(
    @CurrentMember() member: MemberContext,
    @Query({ schema: summarySchema }) q: z.infer<typeof summarySchema>,
  ) {
    return this.inventory.summary(member, q.branchId);
  }

  @Get('movements')
  @RequirePermission('inventory.view')
  movements(
    @CurrentMember() member: MemberContext,
    @Query({ schema: movementsSchema }) q: z.infer<typeof movementsSchema>,
  ) {
    return this.inventory.movements(member, q);
  }

  /** Opening stock, purchases, recounts and write-offs. Retry with the same clientOperationId is safe. */
  @Post('adjustments')
  @RequirePermission('inventory.adjust')
  adjust(
    @CurrentMember() member: MemberContext,
    @Body({ schema: adjustmentSchema }) body: AdjustmentInput,
  ) {
    return this.inventory.adjust(member, body);
  }
}
