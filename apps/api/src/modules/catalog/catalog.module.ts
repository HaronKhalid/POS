import { Module } from '@nestjs/common';
import { DevicesModule } from '../devices/devices.module.js';
import { CatalogController } from './catalog.controller.js';
import { CatalogService } from './catalog.service.js';
import { DeviceCatalogController } from './device-catalog.controller.js';

@Module({
  imports: [DevicesModule],
  controllers: [CatalogController, DeviceCatalogController],
  providers: [CatalogService],
})
export class CatalogModule {}
