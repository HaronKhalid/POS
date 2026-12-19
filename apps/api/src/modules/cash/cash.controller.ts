import { Body, Controller, Get, Post, Query } from '@nestjs/common';
import { z } from 'zod';
import {
  CurrentMember,
  Member,
  RequirePermission,
} from '../../access/access.decorators.js';
import type { MemberContext } from '../../access/member-context.js';
import {
  cashBookQuerySchema,
  cashEntrySchema,
  dayCloseSchema,
  listClosesSchema,
  type CashEntryInput,
  type DayCloseInput,
} from './cash.schemas.js';
import { CashService } from './cash.service.js';

@Controller('organizations/:organizationId')
export class CashController {
  constructor(private readonly cash: CashService) {}

  /** `cash.record`, or `cash.record_counter` (flagged cashier_entry): checked in the service. Idempotent on `id`. */
  @Post('cash-entries')
  @Member()
  record(
    @CurrentMember() member: MemberContext,
    @Body({ schema: cashEntrySchema }) body: CashEntryInput,
  ) {
    return this.cash.recordFromMember(member, body);
  }

  @Get('cash-book')
  @RequirePermission('cash.view')
  cashBook(
    @CurrentMember() member: MemberContext,
    @Query({ schema: cashBookQuerySchema })
    q: z.infer<typeof cashBookQuerySchema>,
  ) {
    return this.cash.cashBook(member, q.branchId, q.date);
  }

  @Post('day-closes')
  @RequirePermission('cash.close')
  close(
    @CurrentMember() member: MemberContext,
    @Body({ schema: dayCloseSchema }) body: DayCloseInput,
  ) {
    return this.cash.closeFromMember(member, body);
  }

  @Get('day-closes')
  @RequirePermission('cash.view')
  listCloses(
    @CurrentMember() member: MemberContext,
    @Query({ schema: listClosesSchema }) q: z.infer<typeof listClosesSchema>,
  ) {
    return this.cash.listCloses(member, q);
  }
}
