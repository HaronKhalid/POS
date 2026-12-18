import { Module } from '@nestjs/common';
import { DevicesModule } from '../devices/devices.module.js';
import { AuthController } from './auth.controller.js';
import { AuthService } from './auth.service.js';
import { JwtAuth } from './jwt-auth.provider.js';
import { PgRefreshTokenStore } from './refresh-token.store.js';
import { UsersRepository } from './users.repository.js';

@Module({
  imports: [DevicesModule],
  controllers: [AuthController],
  providers: [AuthService, UsersRepository, JwtAuth, PgRefreshTokenStore],
  exports: [UsersRepository],
})
export class AuthModule {}
