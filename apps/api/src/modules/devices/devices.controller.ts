import {
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  Param,
  Post,
} from '@nestjs/common';
import { z } from 'zod';
import {
  CurrentMember,
  PublicRoute,
  RequirePermission,
} from '../../access/access.decorators.js';
import type { MemberContext } from '../../access/member-context.js';
import { DeviceKeyService } from './device-key.service.js';
import { DevicesService } from './devices.service.js';

const registerDeviceSchema = z.strictObject({
  branchId: z.uuid(),
  name: z.string().trim().min(1).max(60),
});
const uuid = z.uuid();

@Controller('organizations/:organizationId/devices')
export class DevicesController {
  constructor(private readonly devices: DevicesService) {}

  /** Returns the device key once. The app must store it in the Android Keystore. */
  @Post()
  @RequirePermission('devices.manage')
  register(
    @CurrentMember() member: MemberContext,
    @Body({ schema: registerDeviceSchema })
    body: z.infer<typeof registerDeviceSchema>,
  ) {
    return this.devices.register(member, body);
  }

  @Get()
  @RequirePermission('devices.manage')
  list(@CurrentMember() member: MemberContext) {
    return this.devices.list(member);
  }

  @Post(':deviceId/revoke')
  @HttpCode(204)
  @RequirePermission('devices.manage')
  async revoke(
    @CurrentMember() member: MemberContext,
    @Param('deviceId', { schema: uuid }) deviceId: string,
  ) {
    await this.devices.revoke(member, deviceId);
  }
}

/** Routes a registered device calls with its key (`X-Device-Key`), before anyone signs in on it. */
@Controller('device')
@PublicRoute()
export class DeviceSelfController {
  constructor(
    private readonly keys: DeviceKeyService,
    private readonly devices: DevicesService,
  ) {}

  @Get()
  async me(@Headers('x-device-key') key: string | undefined) {
    return this.devices.describe(await this.keys.authenticate(key));
  }

  /** The PIN sign-in screen: who may sign in on this device. */
  @Get('staff')
  async staff(@Headers('x-device-key') key: string | undefined) {
    return this.devices.staff(await this.keys.authenticate(key));
  }
}
