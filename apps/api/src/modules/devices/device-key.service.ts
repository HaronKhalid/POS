import { Injectable, UnauthorizedException } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { and, eq, isNull } from 'drizzle-orm';
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import type { Database } from '../../db/database.js';
import { branches, devices, organizations } from '../../db/schema.js';

export interface DeviceIdentity {
  deviceId: string;
  organizationId: string;
  branchId: string;
  code: number;
  name: string;
}

// The id part must be a real UUID: `[0-9a-f-]{36}` let "dtd_----…" through to a uuid cast → 500.
const KEY_PATTERN =
  /^dtd_([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})_([A-Za-z0-9_-]{43})$/;
const sha256 = (value: string) =>
  createHash('sha256').update(value).digest('hex');

/**
 * Device keys look like `dtd_<deviceId>_<secret>`. Only SHA-256(secret) is stored; the key is shown once
 * at registration and kept in the Android Keystore. The prefix lets secret scanners spot a leaked key.
 */
@Injectable()
export class DeviceKeyService {
  constructor(@InjectDrizzle() private readonly db: Database) {}

  generate(deviceId: string): { key: string; hash: string } {
    const secret = randomBytes(32).toString('base64url');
    return { key: `dtd_${deviceId}_${secret}`, hash: sha256(secret) };
  }

  newDeviceId(): string {
    return crypto.randomUUID();
  }

  /** The device for a key, or 401. Revoked devices, archived branches and suspended shops are refused. */
  async authenticate(key: string | undefined): Promise<DeviceIdentity> {
    const match = key ? KEY_PATTERN.exec(key) : null;
    if (!match) throw new UnauthorizedException('Invalid device key');
    const [, deviceId, secret] = match;

    const [row] = await this.db
      .select({
        deviceId: devices.id,
        organizationId: devices.organizationId,
        branchId: devices.branchId,
        code: devices.code,
        name: devices.name,
        keyHash: devices.keyHash,
      })
      .from(devices)
      .innerJoin(branches, eq(branches.id, devices.branchId))
      .innerJoin(organizations, eq(organizations.id, devices.organizationId))
      .where(
        and(
          eq(devices.id, deviceId),
          isNull(devices.revokedAt),
          eq(branches.status, 'active'),
          eq(organizations.status, 'active'),
        ),
      );

    const expected = Buffer.from(
      row?.keyHash ?? sha256('no-such-device'),
      'hex',
    );
    const actual = Buffer.from(sha256(secret), 'hex');
    if (!row || !timingSafeEqual(expected, actual))
      throw new UnauthorizedException('Invalid device key');

    await this.db
      .update(devices)
      .set({ lastSeenAt: new Date() })
      .where(eq(devices.id, deviceId));
    const { keyHash: _keyHash, ...identity } = row;
    return identity;
  }
}
