import { Module } from '@nestjs/common';
import { CashModule } from '../cash/cash.module.js';
import { CustomersModule } from '../customers/customers.module.js';
import { DevicesModule } from '../devices/devices.module.js';
import { SalesModule } from '../sales/sales.module.js';
import { DeviceSyncController } from './sync.controller.js';
import { SyncService } from './sync.service.js';

@Module({
  imports: [DevicesModule, CustomersModule, SalesModule, CashModule],
  controllers: [DeviceSyncController],
  providers: [SyncService],
})
export class SyncModule {}
