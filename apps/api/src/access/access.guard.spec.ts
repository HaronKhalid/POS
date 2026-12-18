import {
  ForbiddenException,
  NotFoundException,
  UnauthorizedException,
  type ExecutionContext,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { vi } from 'vitest';
import { ACCESS_RULE, type AccessRule } from './access.decorators.js';
import { AccessGuard } from './access.guard.js';
import type { MemberContext, MemberContextLoader } from './member-context.js';

const ORG = '0193c7a0-0000-7000-8000-000000000001';

function contextFor(
  rule: AccessRule | undefined,
  req: Record<string, unknown>,
): ExecutionContext {
  const handler = function handler() {};
  class Ctrl {}
  if (rule) Reflect.defineMetadata(ACCESS_RULE, rule, handler);
  return {
    getType: () => 'http',
    getHandler: () => handler,
    getClass: () => Ctrl,
    switchToHttp: () => ({ getRequest: () => req }),
  } as unknown as ExecutionContext;
}

describe('AccessGuard', () => {
  const member: MemberContext = {
    membershipId: 'm1',
    organizationId: ORG,
    userId: 'u1',
    roleKey: 'cashier',
    permissions: new Set(['sales.create']),
    allBranches: false,
    branchIds: [],
  };
  const loader = { load: vi.fn() };
  const guard = new AccessGuard(
    new Reflector(),
    loader as unknown as MemberContextLoader,
  );
  const user = { id: 'u1' };

  beforeEach(() => loader.load.mockReset());

  it('denies a route that declares no rule (fail closed)', async () => {
    await expect(
      guard.canActivate(contextFor(undefined, { user, params: {} })),
    ).rejects.toThrow(ForbiddenException);
  });

  it('allows public routes without a user', async () => {
    await expect(
      guard.canActivate(contextFor({ kind: 'public' }, { params: {} })),
    ).resolves.toBe(true);
  });

  it('requires a user for signed-in routes', async () => {
    await expect(
      guard.canActivate(contextFor({ kind: 'signedIn' }, { params: {} })),
    ).rejects.toThrow(UnauthorizedException);
  });

  it('404s a non-member', async () => {
    loader.load.mockResolvedValue(null);
    const ctx = contextFor(
      { kind: 'member' },
      { user, params: { organizationId: ORG } },
    );
    await expect(guard.canActivate(ctx)).rejects.toThrow(NotFoundException);
  });

  it('403s a member without the permission, allows one with it', async () => {
    loader.load.mockResolvedValue(member);
    const req: Record<string, unknown> = {
      user,
      params: { organizationId: ORG },
    };
    await expect(
      guard.canActivate(
        contextFor({ kind: 'permission', permission: 'employees.manage' }, req),
      ),
    ).rejects.toThrow(ForbiddenException);
    await expect(
      guard.canActivate(
        contextFor({ kind: 'permission', permission: 'sales.create' }, req),
      ),
    ).resolves.toBe(true);
    expect(req.member).toBe(member);
  });
});
