import { Controller, Get, Header, Query } from '@nestjs/common';
import { z } from 'zod';
import {
  CurrentMember,
  RequirePermission,
} from '../../access/access.decorators.js';
import type { MemberContext } from '../../access/member-context.js';
import { dateSchema } from '../../common/decimal.js';
import { ReportsService } from './reports.service.js';

const dashboardSchema = z.object({
  branchId: z.uuid().optional(),
  date: dateSchema.optional(),
});
const salesReportSchema = z.object({
  from: z.iso.datetime({ offset: true }),
  to: z.iso.datetime({ offset: true }),
  branchId: z.uuid().optional(),
  cashierUserId: z.uuid().optional(),
  categoryId: z.uuid().optional(),
});

@Controller('organizations/:organizationId/reports')
export class ReportsController {
  constructor(private readonly reports: ReportsService) {}

  @Get('dashboard')
  @RequirePermission('reports.view_sales')
  dashboard(
    @CurrentMember() member: MemberContext,
    @Query({ schema: dashboardSchema }) q: z.infer<typeof dashboardSchema>,
  ) {
    return this.reports.dashboard(member, q);
  }

  /** Declared before `sales` so the literal path wins on any router. */
  @Get('sales.csv')
  @RequirePermission('reports.view_sales')
  @Header('Content-Type', 'text/csv; charset=utf-8')
  @Header('Content-Disposition', 'attachment; filename="sales.csv"')
  @Header('Cache-Control', 'no-store')
  salesCsv(
    @CurrentMember() member: MemberContext,
    @Query({ schema: salesReportSchema }) q: z.infer<typeof salesReportSchema>,
  ) {
    return this.reports.salesCsv(member, q);
  }

  @Get('sales')
  @RequirePermission('reports.view_sales')
  sales(
    @CurrentMember() member: MemberContext,
    @Query({ schema: salesReportSchema }) q: z.infer<typeof salesReportSchema>,
  ) {
    return this.reports.sales(member, q);
  }
}
