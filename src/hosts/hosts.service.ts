import {
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { randomBytes, randomUUID } from 'crypto';
import {
  AccessFlagsRow,
  DatabaseService,
  DEFAULT_ACCESS,
} from '../database/database.service';
import { PatchHostDto, RegisterHostDto } from './dto/hosts.dto';
import { HostEventsService } from './host-events.service';

type HostRow = {
  id: string;
  name: string;
  owner_user_id: string | null;
  device_token: string;
  pair_code: string;
  access_json: string;
  blocked_packages_json?: string | null;
  fcm_token?: string | null;
  locked?: number | null;
  last_seen_at: string | null;
  created_at: string;
};

@Injectable()
export class HostsService {
  constructor(
    private readonly db: DatabaseService,
    private readonly events: HostEventsService,
  ) {}

  private offlineAfterMs() {
    return Number(process.env.HOST_OFFLINE_AFTER_MS ?? 45_000);
  }

  private isOnline(lastSeenAt: string | null): boolean {
    if (!lastSeenAt) return false;
    const age = Date.now() - new Date(lastSeenAt).getTime();
    return age <= this.offlineAfterMs();
  }

  private parsePackages(raw: string | null | undefined): string[] {
    try {
      const arr = JSON.parse(raw || '[]') as unknown;
      if (!Array.isArray(arr)) return [];
      return arr
        .filter((x): x is string => typeof x === 'string')
        .map((s) => s.trim())
        .filter(Boolean);
    } catch {
      return [];
    }
  }

  private toDto(row: HostRow) {
    const access = JSON.parse(row.access_json) as AccessFlagsRow;
    return {
      id: row.id,
      name: row.name,
      online: this.isOnline(row.last_seen_at),
      access,
      blockedPackages: this.parsePackages(row.blocked_packages_json),
      locked: Boolean(row.locked),
      lastSeenAt: row.last_seen_at,
      pairCode: row.owner_user_id ? undefined : row.pair_code,
      paired: Boolean(row.owner_user_id),
    };
  }

  private pairCode(): string {
    return randomBytes(3).toString('hex').toUpperCase();
  }

  register(dto: RegisterHostDto) {
    const id = randomUUID();
    const deviceToken = randomBytes(32).toString('hex');
    const code = this.pairCode();
    const createdAt = new Date().toISOString();
    const name = dto.name?.trim() || `Host-${code}`;
    this.db.connection
      .prepare(
        `INSERT INTO hosts
         (id, name, owner_user_id, device_token, pair_code, access_json, blocked_packages_json, last_seen_at, created_at)
         VALUES (?, ?, NULL, ?, ?, ?, '[]', NULL, ?)`,
      )
      .run(
        id,
        name,
        deviceToken,
        code,
        JSON.stringify(DEFAULT_ACCESS),
        createdAt,
      );
    return {
      id,
      name,
      deviceToken,
      pairCode: code,
      access: DEFAULT_ACCESS,
      blockedPackages: [] as string[],
    };
  }

  pair(ownerUserId: string, code: string) {
    const normalized = code.trim().toUpperCase();
    const row = this.db.connection
      .prepare('SELECT * FROM hosts WHERE pair_code = ?')
      .get(normalized) as HostRow | undefined;
    if (!row) {
      throw new NotFoundException('Invalid pair code');
    }
    if (row.owner_user_id && row.owner_user_id !== ownerUserId) {
      throw new ForbiddenException('Host already paired to another account');
    }
    this.db.connection
      .prepare('UPDATE hosts SET owner_user_id = ? WHERE id = ?')
      .run(ownerUserId, row.id);
    const updated = this.db.connection
      .prepare('SELECT * FROM hosts WHERE id = ?')
      .get(row.id) as HostRow;
    return this.toDto(updated);
  }

  listForOwner(ownerUserId: string) {
    const rows = this.db.connection
      .prepare(
        'SELECT * FROM hosts WHERE owner_user_id = ? ORDER BY created_at DESC',
      )
      .all(ownerUserId) as HostRow[];
    return rows.map((r) => this.toDto(r));
  }

  patch(ownerUserId: string, hostId: string, dto: PatchHostDto) {
    const row = this.requireOwned(ownerUserId, hostId);
    const access = dto.access
      ? (dto.access as AccessFlagsRow)
      : (JSON.parse(row.access_json) as AccessFlagsRow);
    const name = dto.name?.trim() || row.name;
    const blocked =
      dto.blockedPackages !== undefined
        ? dto.blockedPackages.map((s) => s.trim()).filter(Boolean)
        : this.parsePackages(row.blocked_packages_json);
    this.db.connection
      .prepare(
        'UPDATE hosts SET name = ?, access_json = ?, blocked_packages_json = ? WHERE id = ?',
      )
      .run(name, JSON.stringify(access), JSON.stringify(blocked), hostId);
    const updated = this.db.connection
      .prepare('SELECT * FROM hosts WHERE id = ?')
      .get(hostId) as HostRow;
    const dtoOut = this.toDto(updated);
    this.events.emitPolicyUpdated({
      hostId: dtoOut.id,
      name: dtoOut.name,
      access: dtoOut.access,
      blockedPackages: dtoOut.blockedPackages,
    });
    return dtoOut;
  }

  remove(ownerUserId: string, hostId: string) {
    this.requireOwned(ownerUserId, hostId);
    this.db.connection.prepare('DELETE FROM hosts WHERE id = ?').run(hostId);
    return { ok: true };
  }

  heartbeat(hostId: string, locked?: boolean) {
    const now = new Date().toISOString();
    if (typeof locked === 'boolean') {
      this.db.connection
        .prepare('UPDATE hosts SET last_seen_at = ?, locked = ? WHERE id = ?')
        .run(now, locked ? 1 : 0, hostId);
    } else {
      this.db.connection
        .prepare('UPDATE hosts SET last_seen_at = ? WHERE id = ?')
        .run(now, hostId);
    }
    const row = this.db.connection
      .prepare('SELECT * FROM hosts WHERE id = ?')
      .get(hostId) as HostRow;
    return {
      ok: true,
      lastSeenAt: now,
      online: true,
      access: JSON.parse(row.access_json) as AccessFlagsRow,
      blockedPackages: this.parsePackages(row.blocked_packages_json),
      locked: Boolean(row.locked),
      name: row.name,
      paired: Boolean(row.owner_user_id),
    };
  }

  getOwnerUserId(hostId: string): string | null {
    const row = this.db.connection
      .prepare('SELECT owner_user_id FROM hosts WHERE id = ?')
      .get(hostId) as { owner_user_id: string | null } | undefined;
    return row?.owner_user_id ?? null;
  }

  findOwnedForSession(ownerUserId: string, hostId: string) {
    const row = this.db.connection
      .prepare('SELECT * FROM hosts WHERE id = ?')
      .get(hostId) as HostRow | undefined;
    if (!row || row.owner_user_id !== ownerUserId) return null;
    return {
      id: row.id,
      name: row.name,
      access: JSON.parse(row.access_json) as AccessFlagsRow,
      blockedPackages: this.parsePackages(row.blocked_packages_json),
    };
  }

  getAccess(hostId: string): AccessFlagsRow | null {
    const row = this.db.connection
      .prepare('SELECT access_json FROM hosts WHERE id = ?')
      .get(hostId) as { access_json: string } | undefined;
    if (!row) return null;
    return JSON.parse(row.access_json) as AccessFlagsRow;
  }

  setFcmToken(hostId: string, fcmToken: string) {
    this.db.connection
      .prepare('UPDATE hosts SET fcm_token = ? WHERE id = ?')
      .run(fcmToken, hostId);
    return { ok: true };
  }

  getFcmToken(hostId: string): string | null {
    const row = this.db.connection
      .prepare('SELECT fcm_token FROM hosts WHERE id = ?')
      .get(hostId) as { fcm_token: string | null } | undefined;
    return row?.fcm_token ?? null;
  }

  findByDeviceToken(token: string): HostRow | undefined {
    return this.db.connection
      .prepare('SELECT * FROM hosts WHERE device_token = ?')
      .get(token) as HostRow | undefined;
  }

  private requireOwned(ownerUserId: string, hostId: string): HostRow {
    const row = this.db.connection
      .prepare('SELECT * FROM hosts WHERE id = ?')
      .get(hostId) as HostRow | undefined;
    if (!row) {
      throw new NotFoundException('Host not found');
    }
    if (row.owner_user_id !== ownerUserId) {
      throw new ForbiddenException('Not your host');
    }
    return row;
  }
}
