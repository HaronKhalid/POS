import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { and, asc, desc, eq, inArray, isNotNull, or, sql } from 'drizzle-orm';
import {
  assertBranchAccess,
  type MemberContext,
} from '../../access/member-context.js';
import type { Database } from '../../db/database.js';
import {
  branches,
  devices,
  membershipBranches,
  memberships,
  organizations,
  refreshTokens,
  revokedRefreshTokenFamilies,
  roles,
  users,
} from '../../db/schema.js';
import { AuditService } from '../audit/audit.service.js';
import { DeviceKeyService, type DeviceIdentity } from './device-key.service.js';

const MAX_DEVICE_CODE = 99;

const deviceColumns = {
  id: devices.id,
  branchId: devices.branchId,
  code: devices.code,
  name: devices.name,
  lastSeenAt: devices.lastSeenAt,
  revokedAt: devices.revokedAt,
  createdAt: devices.createdAt,
};

@Injectable()
export class DevicesService {
  constructor(
    @InjectDrizzle() private readonly db: Database,
    private readonly keys: DeviceKeyService,
    private readonly audit: AuditService,
  ) {}

  async register(
    member: MemberContext,
    input: { branchId: string; name: string },
  ) {
    assertBranchAccess(member, input.branchId);
    const id = this.keys.newDeviceId();
    const { key, hash } = this.keys.generate(id);

    const device = await this.db.transaction(async (tx) => {
      // Lock the branch row: serialises code assignment for this branch.
      const [branch] = await tx
        .select({ id: branches.id })
        .from(branches)
        .where(
          and(
            eq(branches.id, input.branchId),
            eq(branches.organizationId, member.organizationId),
            eq(branches.status, 'active'),
          ),
        )
        .for('update');
      if (!branch) throw new NotFoundException('Branch not found');

      const [last] = await tx
        .select({ code: devices.code })
        .from(devices)
        .where(eq(devices.branchId, input.branchId))
        .orderBy(desc(devices.code))
        .limit(1);
      const code = (last?.code ?? 0) + 1;
      if (code > MAX_DEVICE_CODE)
        throw new ConflictException('This branch has reached its device limit');

      const [created] = await tx
        .insert(devices)
        .values({
          id,
          organizationId: member.organizationId,
          branchId: input.branchId,
          code,
          name: input.name,
          keyHash: hash,
          registeredByUserId: member.userId,
        })
        .returning(deviceColumns);
      await this.audit.record(
        {
          organizationId: member.organizationId,
          actorUserId: member.userId,
          action: 'device.registered',
          entityType: 'device',
          entityId: id,
          metadata: { branchId: input.branchId, code, name: input.name },
        },
        tx,
      );
      return created;
    });

    return { device, deviceKey: key };
  }

  async list(member: MemberContext) {
    if (!member.allBranches && member.branchIds.length === 0) return [];
    return this.db
      .select(deviceColumns)
      .from(devices)
      .where(
        and(
          eq(devices.organizationId, member.organizationId),
          member.allBranches
            ? undefined
            : inArray(devices.branchId, [...member.branchIds]),
        ),
      )
      .orderBy(asc(devices.createdAt));
  }

  async revoke(member: MemberContext, deviceId: string) {
    return this.db.transaction(async (tx) => {
      const [device] = await tx
        .select({
          id: devices.id,
          branchId: devices.branchId,
          revokedAt: devices.revokedAt,
        })
        .from(devices)
        .where(
          and(
            eq(devices.id, deviceId),
            eq(devices.organizationId, member.organizationId),
          ),
        );
      if (!device) throw new NotFoundException('Device not found');
      assertBranchAccess(member, device.branchId);
      if (device.revokedAt) return;

      await tx
        .update(devices)
        .set({ revokedAt: new Date() })
        .where(eq(devices.id, deviceId));
      // End every PIN session started on this phone: its refresh tokens carry the `dev` claim.
      // (Access tokens are refused by JwtAuth as soon as the device is revoked.)
      await tx.execute(sql`
        insert into ${revokedRefreshTokenFamilies} (family_id)
        select distinct family_id from ${refreshTokens} where claims->>'dev' = ${deviceId}
        on conflict do nothing`);
      await this.audit.record(
        {
          organizationId: member.organizationId,
          actorUserId: member.userId,
          action: 'device.revoked',
          entityType: 'device',
          entityId: deviceId,
        },
        tx,
      );
    });
  }

  async describe(device: DeviceIdentity) {
    const [row] = await this.db
      .select({
        organizationId: organizations.id,
        organizationName: organizations.name,
        currencyCode: organizations.currencyCode,
        timezone: organizations.timezone,
        address: organizations.address,
        phone: organizations.phone,
        receiptFooter: organizations.receiptFooter,
        cashierDiscountLimitPct: organizations.cashierDiscountLimitPct,
        branchName: branches.name,
        branchCode: branches.code,
        branchAddress: branches.address,
        branchPhone: branches.phone,
      })
      .from(branches)
      .innerJoin(organizations, eq(organizations.id, branches.organizationId))
      .where(eq(branches.id, device.branchId));
    return {
      device: { id: device.deviceId, code: device.code, name: device.name },
      organization: {
        id: row.organizationId,
        name: row.organizationName,
        currencyCode: row.currencyCode,
        timezone: row.timezone,
        address: row.address,
        phone: row.phone,
        receiptFooter: row.receiptFooter,
        cashierDiscountLimitPct: row.cashierDiscountLimitPct,
      },
      branch: {
        id: device.branchId,
        code: row.branchCode,
        name: row.branchName,
        address: row.branchAddress,
        phone: row.branchPhone,
      },
    };
  }

  /** Who can sign in on this device: active members with a PIN and access to the device's branch. */
  staff(device: DeviceIdentity) {
    return this.db
      .selectDistinct({
        membershipId: memberships.id,
        fullName: users.fullName,
        roleKey: roles.key,
      })
      .from(memberships)
      .innerJoin(users, eq(users.id, memberships.userId))
      .innerJoin(roles, eq(roles.id, memberships.roleId))
      .leftJoin(
        membershipBranches,
        and(
          eq(membershipBranches.membershipId, memberships.id),
          eq(membershipBranches.branchId, device.branchId),
        ),
      )
      .where(
        and(
          eq(memberships.organizationId, device.organizationId),
          eq(memberships.status, 'active'),
          eq(users.status, 'active'),
          or(
            eq(memberships.allBranches, true),
            eq(membershipBranches.branchId, device.branchId),
          ),
          isNotNull(memberships.pinHash),
        ),
      )
      .orderBy(asc(users.fullName));
  }
}
