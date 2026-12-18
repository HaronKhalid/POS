import { Injectable } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { and, eq } from 'drizzle-orm';
import type { Database, DbOrTx } from '../../db/database.js';
import { users } from '../../db/schema.js';
import type { AppUser } from './app-user.js';

const publicColumns = {
  id: users.id,
  email: users.email,
  fullName: users.fullName,
  phone: users.phone,
};

/** The only place password hashes are read. Everything else receives an AppUser. */
@Injectable()
export class UsersRepository {
  constructor(@InjectDrizzle() private readonly db: Database) {}

  async findActiveById(
    id: string,
    db: DbOrTx = this.db,
  ): Promise<AppUser | null> {
    const [user] = await db
      .select(publicColumns)
      .from(users)
      .where(and(eq(users.id, id), eq(users.status, 'active')));
    return user ?? null;
  }

  async findCredentials(
    email: string,
  ): Promise<{ user: AppUser; passwordHash: string | null } | null> {
    const [row] = await this.db
      .select({ ...publicColumns, passwordHash: users.passwordHash })
      .from(users)
      .where(
        and(eq(users.email, email.toLowerCase()), eq(users.status, 'active')),
      );
    if (!row) return null;
    const { passwordHash, ...user } = row;
    return { user, passwordHash };
  }

  async updatePasswordHash(id: string, passwordHash: string): Promise<void> {
    await this.db
      .update(users)
      .set({ passwordHash, updatedAt: new Date() })
      .where(eq(users.id, id));
  }
}
