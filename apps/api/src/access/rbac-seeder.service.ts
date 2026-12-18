import { Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { and, eq, isNull, notInArray, sql } from 'drizzle-orm';
import type { Database } from '../db/database.js';
import { permissions, rolePermissions, roles } from '../db/schema.js';
import {
  ALL_PERMISSIONS,
  PERMISSIONS,
  SYSTEM_ROLES,
  type SystemRoleKey,
} from './permissions.js';

/**
 * Makes the database's permissions and system roles match `permissions.ts`.
 * Idempotent; runs at startup in one transaction, so code and data never disagree.
 */
@Injectable()
export class RbacSeeder implements OnApplicationBootstrap {
  private readonly logger = new Logger(RbacSeeder.name);

  constructor(@InjectDrizzle() private readonly db: Database) {}

  async onApplicationBootstrap(): Promise<void> {
    await this.sync();
  }

  async sync(): Promise<void> {
    await this.db.transaction(async (tx) => {
      // Serialise concurrent boots (several instances, parallel test files).
      await tx.execute(sql`select pg_advisory_xact_lock(727001)`);

      await tx
        .insert(permissions)
        .values(
          ALL_PERMISSIONS.map((key) => ({
            key,
            description: PERMISSIONS[key],
          })),
        )
        .onConflictDoUpdate({
          target: permissions.key,
          set: { description: sql`excluded.description` },
        });

      for (const [key, def] of Object.entries(SYSTEM_ROLES) as [
        SystemRoleKey,
        (typeof SYSTEM_ROLES)[SystemRoleKey],
      ][]) {
        let [role] = await tx
          .select({ id: roles.id })
          .from(roles)
          .where(and(eq(roles.key, key), isNull(roles.organizationId)));
        if (!role) {
          [role] = await tx
            .insert(roles)
            .values({ key, name: def.name, isSystem: true })
            .returning({ id: roles.id });
        } else {
          await tx
            .update(roles)
            .set({ name: def.name })
            .where(eq(roles.id, role.id));
        }
        await tx
          .delete(rolePermissions)
          .where(
            and(
              eq(rolePermissions.roleId, role.id),
              notInArray(rolePermissions.permissionKey, def.permissions),
            ),
          );
        await tx
          .insert(rolePermissions)
          .values(
            def.permissions.map((permissionKey) => ({
              roleId: role.id,
              permissionKey,
            })),
          )
          .onConflictDoNothing();
      }

      await tx
        .delete(permissions)
        .where(notInArray(permissions.key, ALL_PERMISSIONS));
    });
    this.logger.log(
      `Synced ${ALL_PERMISSIONS.length} permissions and ${Object.keys(SYSTEM_ROLES).length} system roles`,
    );
  }
}
