import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { z } from 'zod';
import type { AppUser } from '../modules/auth/app-user.js';
import { ACCESS_RULE, type AccessRule } from './access.decorators.js';
import { MemberContextLoader, type MemberContext } from './member-context.js';

const uuidSchema = z.uuid();

/**
 * Global authorization guard, registered after AuthenticationModule's guard.
 * Deny by default: a route with no access rule is refused, so forgetting a decorator fails closed.
 * Tenant scope comes from the `:organizationId` route param, validated against the caller's
 * membership in the database. A non-member gets 404, so other tenants' ids reveal nothing.
 */
@Injectable()
export class AccessGuard implements CanActivate {
  private readonly logger = new Logger(AccessGuard.name);

  constructor(
    private readonly reflector: Reflector,
    private readonly members: MemberContextLoader,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    if (context.getType() !== 'http') return false;
    const rule = this.reflector.getAllAndOverride<AccessRule | undefined>(
      ACCESS_RULE,
      [context.getHandler(), context.getClass()],
    );
    if (!rule) {
      this.logger.error(
        `Route ${context.getClass().name}.${context.getHandler().name} declares no access rule; denied`,
      );
      throw new ForbiddenException('Access denied');
    }
    if (rule.kind === 'public') return true;

    const req = context.switchToHttp().getRequest<{
      user?: AppUser | null;
      params: Record<string, string>;
      member?: MemberContext;
    }>();
    const user = req.user;
    if (!user) throw new UnauthorizedException();
    if (rule.kind === 'signedIn') return true;

    const organizationId = req.params.organizationId;
    if (!organizationId) {
      throw new Error(
        `Route ${context.getHandler().name} uses a member rule without an :organizationId param`,
      );
    }
    if (!uuidSchema.safeParse(organizationId).success)
      throw new NotFoundException('Organization not found');
    // A PIN session (issued on a shop's counter phone) works only in that shop, even if the same
    // person also belongs to, or owns, other shops (security finding SEC-02).
    if (user.pinDevice && user.pinDevice.organizationId !== organizationId)
      throw new NotFoundException('Organization not found');

    const member = await this.members.load(user.id, organizationId);
    if (!member) throw new NotFoundException('Organization not found');
    req.member = member;

    if (
      rule.kind === 'permission' &&
      !member.permissions.has(rule.permission)
    ) {
      throw new ForbiddenException(
        'You do not have permission to perform this action.',
      );
    }
    return true;
  }
}
