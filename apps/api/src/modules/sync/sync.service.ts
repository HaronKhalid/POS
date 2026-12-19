import { HttpException, Injectable } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { and, eq } from 'drizzle-orm';
import { z } from 'zod';
import {
  canAccessBranch,
  MemberContextLoader,
  type MemberContext,
} from '../../access/member-context.js';
import type { PermissionKey } from '../../access/permissions.js';
import type { Database } from '../../db/database.js';
import { memberships } from '../../db/schema.js';
import {
  deviceCashEntrySchema,
  deviceDayCloseSchema,
} from '../cash/cash.schemas.js';
import { CashService } from '../cash/cash.service.js';
import {
  deviceCustomerSchema,
  deviceLedgerEntrySchema,
} from '../customers/customers.schemas.js';
import {
  CustomersService,
  type WriterContext,
} from '../customers/customers.service.js';
import type { DeviceIdentity } from '../devices/device-key.service.js';
import { saleUploadSchema } from '../sales/sales.schemas.js';
import { SalesService } from '../sales/sales.service.js';

export const OP_TYPES = [
  'customer.upsert',
  'sale.create',
  'ledger.entry',
  'cash.entry',
  'day.close',
] as const;

const opSchema = z.strictObject({
  opId: z.uuid(),
  type: z.enum(OP_TYPES),
  /** Who did it on the phone. Not needed for sale.create (the cashier is in the sale). */
  actorMembershipId: z.uuid().optional(),
  payload: z.unknown(),
});

export interface OpResult {
  opId: string | null;
  status: 'accepted' | 'duplicate' | 'rejected';
  id?: string;
  flags: string[];
  errors: string[];
}

const issues = (e: z.ZodError) =>
  e.issues.map((i) => `${i.path.join('.') || 'payload'}: ${i.message}`);

/**
 * One outbox, many kinds (M4 contract §7). Operations run in order, each in its own transaction, and
 * each answers accepted / duplicate / rejected on its own. Authority: the actor must be a member of
 * the device's shop (else rejected); a member without the permission (or not allowed on this branch)
 * is accepted with the flag `not_permitted`, except a day close, which is rejected.
 * An unexpected server error fails the whole request: every op is idempotent, so the phone simply
 * retries the batch and already-applied ops come back as `duplicate`.
 */
@Injectable()
export class SyncService {
  constructor(
    @InjectDrizzle() private readonly db: Database,
    private readonly members: MemberContextLoader,
    private readonly customers: CustomersService,
    private readonly sales: SalesService,
    private readonly cash: CashService,
  ) {}

  async push(
    device: DeviceIdentity,
    operations: unknown[],
  ): Promise<{ results: OpResult[] }> {
    const results: OpResult[] = [];
    let prefix: string | undefined;
    for (const raw of operations) {
      const parsed = opSchema.safeParse(raw);
      if (!parsed.success) {
        const opId = (raw as { opId?: unknown } | null)?.opId;
        results.push({
          opId: typeof opId === 'string' ? opId : null,
          status: 'rejected',
          flags: [],
          errors: issues(parsed.error),
        });
        continue;
      }
      const op = parsed.data;
      try {
        if (op.type === 'sale.create') {
          prefix ??= await this.sales.receiptPrefix(device);
          results.push(await this.saleCreate(device, prefix, op));
        } else {
          results.push(await this.actorOp(device, op));
        }
      } catch (error) {
        if (!(error instanceof HttpException)) throw error;
        results.push({
          opId: op.opId,
          status: 'rejected',
          flags: [],
          errors: [error.message],
        });
      }
    }
    return { results };
  }

  private async saleCreate(
    device: DeviceIdentity,
    prefix: string,
    op: z.infer<typeof opSchema>,
  ): Promise<OpResult> {
    const sale = saleUploadSchema.safeParse(op.payload);
    if (!sale.success) return this.rejected(op.opId, issues(sale.error));
    const r = await this.sales.uploadOne(device, prefix, sale.data);
    if (r.status === 'rejected') return this.rejected(op.opId, r.errors);
    return {
      opId: op.opId,
      status: r.status,
      id: r.saleId,
      flags: r.status === 'accepted' ? r.flags : [],
      errors: [],
    };
  }

  private async actorOp(
    device: DeviceIdentity,
    op: z.infer<typeof opSchema>,
  ): Promise<OpResult> {
    if (!op.actorMembershipId)
      return this.rejected(op.opId, ['actorMembershipId is required']);
    const actor = await this.actor(device, op.actorMembershipId);
    if (!actor)
      return this.rejected(op.opId, [
        'actorMembershipId: not a member of this shop',
      ]);
    const allowed = (key: PermissionKey) =>
      !!actor.ctx &&
      actor.ctx.permissions.has(key) &&
      canAccessBranch(actor.ctx, device.branchId);
    const writer = (flags: string[]): WriterContext => ({
      organizationId: device.organizationId,
      membershipId: op.actorMembershipId!,
      userId: actor.userId,
      deviceId: device.deviceId,
      flags,
    });

    switch (op.type) {
      case 'customer.upsert': {
        const p = deviceCustomerSchema.safeParse(op.payload);
        if (!p.success) return this.rejected(op.opId, issues(p.error));
        const r = await this.customers.upsert(
          writer(allowed('customers.manage') ? [] : ['not_permitted']),
          p.data,
        );
        return {
          opId: op.opId,
          status: r.status,
          id: r.customer.id,
          flags: allowed('customers.manage') ? [] : ['not_permitted'],
          errors: [],
        };
      }
      case 'ledger.entry': {
        const p = deviceLedgerEntrySchema.safeParse(op.payload);
        if (!p.success) return this.rejected(op.opId, issues(p.error));
        const r = await this.customers.addEntry(
          writer(allowed('customers.manage') ? [] : ['not_permitted']),
          { ...p.data, branchId: device.branchId },
        );
        if (r.status === 'not_found')
          return this.rejected(op.opId, [
            'customerId: unknown customer (upload customer.upsert first)',
          ]);
        if (r.status === 'rejected') return this.rejected(op.opId, r.errors);
        return {
          opId: op.opId,
          status: r.status,
          id: r.id,
          flags: r.flags,
          errors: [],
        };
      }
      case 'cash.entry': {
        const p = deviceCashEntrySchema.safeParse(op.payload);
        if (!p.success) return this.rejected(op.opId, issues(p.error));
        const flags = allowed('cash.record')
          ? []
          : allowed('cash.record_counter')
            ? ['cashier_entry']
            : ['not_permitted'];
        const r = await this.cash.record(
          writer(flags),
          device.branchId,
          p.data,
        );
        if (r.status === 'rejected') return this.rejected(op.opId, r.errors);
        return { ...r, opId: op.opId, errors: [] };
      }
      case 'day.close': {
        if (!allowed('cash.close'))
          return this.rejected(op.opId, [
            'not_permitted: this member cannot close the day',
          ]);
        const p = deviceDayCloseSchema.safeParse(op.payload);
        if (!p.success) return this.rejected(op.opId, issues(p.error));
        const r = await this.cash.close(
          writer([]),
          device.branchId,
          p.data,
          true,
        );
        if (r.status === 'rejected') return this.rejected(op.opId, r.errors);
        return {
          opId: op.opId,
          status: r.status,
          id: r.id,
          flags: r.flags,
          errors: [],
        };
      }
      default:
        return this.rejected(op.opId, [`Unsupported type ${op.type}`]);
    }
  }

  /** The actor's membership in the device's shop (any status), with live permissions if active. */
  private async actor(
    device: DeviceIdentity,
    membershipId: string,
  ): Promise<{ userId: string; ctx: MemberContext | null } | null> {
    const [m] = await this.db
      .select({ userId: memberships.userId })
      .from(memberships)
      .where(
        and(
          eq(memberships.id, membershipId),
          eq(memberships.organizationId, device.organizationId),
        ),
      );
    if (!m) return null;
    return {
      userId: m.userId,
      ctx: await this.members.load(m.userId, device.organizationId),
    };
  }

  private rejected(opId: string, errors: string[]): OpResult {
    return { opId, status: 'rejected', flags: [], errors };
  }
}
