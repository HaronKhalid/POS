import { Module } from '@nestjs/common';
import { CashModule } from '../cash/cash.module.js';
import { ReportsController } from './reports.controller.js';
import { ReportsService } from './reports.service.js';

@Module({
  imports: [CashModule],
  controllers: [ReportsController],
  providers: [ReportsService],
})
export class ReportsModule {}
