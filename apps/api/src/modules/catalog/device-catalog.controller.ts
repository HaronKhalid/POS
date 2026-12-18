import { Controller, Get, Headers, Query } from '@nestjs/common';
import { z } from 'zod';
import { PublicRoute } from '../../access/access.decorators.js';
import type { MemberContext } from '../../access/member-context.js';
import { DeviceKeyService } from '../devices/device-key.service.js';
import { syncSchema } from './catalog.schemas.js';
import { CatalogService } from './catalog.service.js';

/**
 * The same catalogue feed for a registered device (`X-Device-Key`), so the phone keeps its offline
 * copy fresh even when nobody is signed in. Devices never see purchase cost.
 */
@Controller('device/sync/catalog')
@PublicRoute()
export class DeviceCatalogController {
  constructor(
    private readonly keys: DeviceKeyService,
    private readonly catalog: CatalogService,
  ) {}

  @Get()
  async changes(
    @Headers('x-device-key') key: string | undefined,
    @Query({ schema: syncSchema }) query: z.infer<typeof syncSchema>,
  ) {
    const device = await this.keys.authenticate(key);
    // A read-only viewer scoped to the device's shop and branch: products.view only, no cost.
    const viewer: MemberContext = {
      membershipId: '',
      organizationId: device.organizationId,
      userId: '',
      roleKey: 'device',
      permissions: new Set(['products.view']),
      allBranches: false,
      branchIds: [device.branchId],
    };
    return this.catalog.changes(viewer, query.since, query.limit);
  }
}
