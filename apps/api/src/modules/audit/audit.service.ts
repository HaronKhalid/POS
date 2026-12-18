import { Injectable } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import type { Database, DbOrTx } from '../../db/database.js';
import { auditLogs } from '../../db/schema.js';

export interface AuditEntry {
  organizationId: string | null;
  actorUserId: string | null;
  deviceId?: string | null;
  action: string;
  entityType: string;
  entityId?: string | null;
  /** Never put secrets, PINs, passwords or tokens here. */
  metadata?: Record<string, unknown>;
}

/** Append-only audit trail. Pass the transaction so the entry commits or rolls back with the change. */
@Injectable()
export class AuditService {
  constructor(@InjectDrizzle() private readonly db: Database) {}

  async record(entry: AuditEntry, db: DbOrTx = this.db): Promise<void> {
    await db.insert(auditLogs).values({
      organizationId: entry.organizationId,
      actorUserId: entry.actorUserId,
      deviceId: entry.deviceId ?? null,
      action: entry.action,
      entityType: entry.entityType,
      entityId: entry.entityId ?? null,
      metadata: entry.metadata ?? {},
    });
  }
}
