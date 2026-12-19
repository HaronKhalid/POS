import { Module } from '@nestjs/common';
import { DevicesModule } from '../devices/devices.module.js';
import { InventoryModule } from '../inventory/inventory.module.js';
import { DeviceSalesController, SalesController } from './sales.controller.js';
import { SalesService } from './sales.service.js';

@Module({
  imports: [DevicesModule, InventoryModule],
  controllers: [DeviceSalesController, SalesController],
  providers: [SalesService],
  exports: [SalesService],
})
export class SalesModule {}
