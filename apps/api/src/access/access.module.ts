import { Global, Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { AccessGuard } from './access.guard.js';
import { MemberContextLoader } from './member-context.js';
import { RbacSeeder } from './rbac-seeder.service.js';

/** Import after AuthenticationModule: global guards run in module order, and this one needs the user. */
@Global()
@Module({
  providers: [
    MemberContextLoader,
    RbacSeeder,
    AccessGuard,
    { provide: APP_GUARD, useExisting: AccessGuard },
  ],
  exports: [MemberContextLoader, RbacSeeder],
})
export class AccessModule {}
