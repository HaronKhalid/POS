import { Controller, Get } from '@nestjs/common';

export interface HealthStatus {
  status: 'ok';
  service: 'dt-pos-api';
  time: string;
}

@Controller('health')
export class HealthController {
  /** Liveness probe. A database readiness check is added with the database layer in Milestone 1. */
  @Get()
  check(): HealthStatus {
    return { status: 'ok', service: 'dt-pos-api', time: new Date().toISOString() };
  }
}
