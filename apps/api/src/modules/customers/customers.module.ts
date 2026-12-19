import { Module } from '@nestjs/common';
import { DevicesModule } from '../devices/devices.module.js';
import {
  CustomersController,
  DeviceCustomersController,
} from './customers.controller.js';
import { CustomersService } from './customers.service.js';

@Module({
  imports: [DevicesModule],
  controllers: [CustomersController, DeviceCustomersController],
  providers: [CustomersService],
  exports: [CustomersService],
})
export class CustomersModule {}
