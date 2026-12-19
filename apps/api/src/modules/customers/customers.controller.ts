import {
  Body,
  Controller,
  Get,
  Headers,
  Param,
  Post,
  Put,
  Query,
} from '@nestjs/common';
import { z } from 'zod';
import {
  CurrentMember,
  PublicRoute,
  RequirePermission,
} from '../../access/access.decorators.js';
import type { MemberContext } from '../../access/member-context.js';
import { syncSchema } from '../catalog/catalog.schemas.js';
import { DeviceKeyService } from '../devices/device-key.service.js';
import {
  customerDetailSchema,
  ledgerEntrySchema,
  listCustomersSchema,
  putCustomerSchema,
  statementSchema,
  type LedgerEntryInput,
  type ListCustomersQuery,
  type PutCustomerInput,
} from './customers.schemas.js';
import { CustomersService } from './customers.service.js';

const uuid = z.uuid();

@Controller('organizations/:organizationId/customers')
export class CustomersController {
  constructor(private readonly customers: CustomersService) {}

  @Get()
  @RequirePermission('customers.view')
  list(
    @CurrentMember() member: MemberContext,
    @Query({ schema: listCustomersSchema }) q: ListCustomersQuery,
  ) {
    return this.customers.list(member, q);
  }

  @Get(':customerId')
  @RequirePermission('customers.view')
  get(
    @CurrentMember() member: MemberContext,
    @Param('customerId', { schema: uuid }) id: string,
    @Query({ schema: customerDetailSchema })
    q: z.infer<typeof customerDetailSchema>,
  ) {
    return this.customers.get(member, id, q);
  }

  @Get(':customerId/statement')
  @RequirePermission('customers.view')
  statement(
    @CurrentMember() member: MemberContext,
    @Param('customerId', { schema: uuid }) id: string,
    @Query({ schema: statementSchema }) q: z.infer<typeof statementSchema>,
  ) {
    return this.customers.statement(member, id, q);
  }

  /** Idempotent upsert by the client-generated id. `creditLimit` needs `customers.credit_limit`. */
  @Put(':customerId')
  @RequirePermission('customers.manage')
  put(
    @CurrentMember() member: MemberContext,
    @Param('customerId', { schema: uuid }) id: string,
    @Body({ schema: putCustomerSchema }) body: PutCustomerInput,
  ) {
    return this.customers.putFromMember(member, id, body);
  }

  /** "You gave" (manual_credit), "you got" (payment), or an owner's signed adjustment. Idempotent on `id`. */
  @Post(':customerId/ledger')
  @RequirePermission('customers.manage')
  addEntry(
    @CurrentMember() member: MemberContext,
    @Param('customerId', { schema: uuid }) id: string,
    @Body({ schema: ledgerEntrySchema }) body: LedgerEntryInput,
  ) {
    return this.customers.addEntryFromMember(member, id, body);
  }
}

/** Customers with balances for the phone's offline khata (`X-Device-Key`), like the catalogue feed. */
@Controller('device/sync/customers')
@PublicRoute()
export class DeviceCustomersController {
  constructor(
    private readonly keys: DeviceKeyService,
    private readonly customers: CustomersService,
  ) {}

  @Get()
  async changes(
    @Headers('x-device-key') key: string | undefined,
    @Query({ schema: syncSchema }) query: z.infer<typeof syncSchema>,
  ) {
    const device = await this.keys.authenticate(key);
    return this.customers.changes(
      device.organizationId,
      query.since,
      query.limit,
    );
  }
}
