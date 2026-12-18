import {
  applyDecorators,
  createParamDecorator,
  ExecutionContext,
  SetMetadata,
} from '@nestjs/common';
import { Public } from '@nestjs/authentication';
import type { PermissionKey } from './permissions.js';
import type { MemberContext } from './member-context.js';

export const ACCESS_RULE = 'dtpos:access-rule';

export type AccessRule =
  | { kind: 'public' }
  | { kind: 'signedIn' }
  | { kind: 'member' }
  | { kind: 'permission'; permission: PermissionKey };

/**
 * Every route must declare exactly one of these; AccessGuard denies a route that declares none.
 *
 * - `PublicRoute()`: no sign-in (health, register, login, device-key routes).
 * - `SignedIn()`: any signed-in user; the handler is responsible for scoping (e.g. `/auth/me`).
 * - `Member()`: route has `:organizationId`; caller must be an active member of it.
 * - `RequirePermission(key)`: as `Member()`, plus the member's role must grant `key`.
 */
export const PublicRoute = () =>
  applyDecorators(
    Public(),
    SetMetadata(ACCESS_RULE, { kind: 'public' } satisfies AccessRule),
  );
export const SignedIn = () =>
  SetMetadata(ACCESS_RULE, { kind: 'signedIn' } satisfies AccessRule);
export const Member = () =>
  SetMetadata(ACCESS_RULE, { kind: 'member' } satisfies AccessRule);
export const RequirePermission = (permission: PermissionKey) =>
  SetMetadata(ACCESS_RULE, {
    kind: 'permission',
    permission,
  } satisfies AccessRule);

/** The caller's membership in the route's organization, resolved by AccessGuard. */
export const CurrentMember = createParamDecorator(
  (_: unknown, ctx: ExecutionContext): MemberContext => {
    const member = ctx
      .switchToHttp()
      .getRequest<{ member?: MemberContext }>().member;
    if (!member)
      throw new Error(
        'CurrentMember used on a route without Member() or RequirePermission()',
      );
    return member;
  },
);
