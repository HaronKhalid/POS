import { Body, Controller, Headers, HttpCode, Post } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { z } from 'zod';
import { PublicRoute } from '../../access/access.decorators.js';
import { DeviceKeyService } from '../devices/device-key.service.js';
import { SyncService } from './sync.service.js';

const pushSchema = z.strictObject({
  operations: z.array(z.unknown()).min(1).max(100),
});

/** The phone's outbox (`X-Device-Key`). Always 200; see each operation's result. */
@Controller('device/sync/push')
@PublicRoute()
export class DeviceSyncController {
  constructor(
    private readonly keys: DeviceKeyService,
    private readonly sync: SyncService,
  ) {}

  @Post()
  @HttpCode(200)
  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  async push(
    @Headers('x-device-key') key: string | undefined,
    @Body({ schema: pushSchema }) body: { operations: unknown[] },
  ) {
    return this.sync.push(await this.keys.authenticate(key), body.operations);
  }
}
