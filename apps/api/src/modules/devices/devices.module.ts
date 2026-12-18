import { Module } from '@nestjs/common';
import { DeviceKeyService } from './device-key.service.js';
import {
  DeviceSelfController,
  DevicesController,
} from './devices.controller.js';
import { DevicesService } from './devices.service.js';

@Module({
  controllers: [DevicesController, DeviceSelfController],
  providers: [DeviceKeyService, DevicesService],
  exports: [DeviceKeyService],
})
export class DevicesModule {}
