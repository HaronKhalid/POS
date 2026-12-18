import {
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  Param,
  Post,
  Query,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { z } from 'zod';
import {
  CurrentMember,
  PublicRoute,
  RequirePermission,
} from '../../access/access.decorators.js';
import type { MemberContext } from '../../access/member-context.js';
import { DeviceKeyService } from '../devices/device-key.service.js';
import {
  listSalesSchema,
  saleBatchSchema,
  summarySchema,
  type ListSalesQuery,
} from './sales.schemas.js';
import { SalesService } from './sales.service.js';

/** Sale upload from a registered device (`X-Device-Key`). Always 200; see each result's status. */
@Controller('device/sales')
@PublicRoute()
export class DeviceSalesController {
  constructor(
    private readonly keys: DeviceKeyService,
    private readonly sales: SalesService,
  ) {}

  @Post()
  @HttpCode(200)
  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  async upload(
    @Headers('x-device-key') key: string | undefined,
    @Body({ schema: saleBatchSchema }) body: { sales: unknown[] },
  ) {
    return this.sales.uploadBatch(
      await this.keys.authenticate(key),
      body.sales,
    );
  }
}

@Controller('organizations/:organizationId/sales')
export class SalesController {
  constructor(private readonly sales: SalesService) {}

  @Get()
  @RequirePermission('sales.view_own')
  list(
    @CurrentMember() member: MemberContext,
    @Query({ schema: listSalesSchema }) q: ListSalesQuery,
  ) {
    return this.sales.list(member, q);
  }

  /** Declared before `:saleId`. */
  @Get('summary')
  @RequirePermission('sales.view_own')
  summary(
    @CurrentMember() member: MemberContext,
    @Query({ schema: summarySchema }) q: z.infer<typeof summarySchema>,
  ) {
    return this.sales.summary(member, q);
  }

  @Get(':saleId')
  @RequirePermission('sales.view_own')
  get(
    @CurrentMember() member: MemberContext,
    @Param('saleId', { schema: z.uuid() }) saleId: string,
  ) {
    return this.sales.get(member, saleId);
  }
}
