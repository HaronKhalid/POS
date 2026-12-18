import { Controller, Get } from '@nestjs/common';
import { PublicRoute } from '../access/access.decorators.js';

export interface HealthStatus {
  status: 'ok';
  service: 'dt-pos-api';
  time: string;
}

@Controller('health')
@PublicRoute()
export class HealthController {
  /** Liveness probe. A database readiness check is added with the database layer in Milestone 1. */
  @Get()
  check(): HealthStatus {
    return {
      status: 'ok',
      service: 'dt-pos-api',
      time: new Date().toISOString(),
    };
  }
}
