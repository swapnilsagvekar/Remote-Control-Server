import {
  CanActivate,
  ExecutionContext,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { DatabaseService } from '../database/database.service';

@Injectable()
export class HostTokenGuard implements CanActivate {
  constructor(private readonly db: DatabaseService) {}

  canActivate(context: ExecutionContext): boolean {
    const req = context.switchToHttp().getRequest();
    const header = (req.headers['authorization'] as string | undefined) ?? '';
    const token = header.startsWith('Bearer ')
      ? header.slice(7)
      : (req.headers['x-host-token'] as string | undefined);
    if (!token) {
      throw new UnauthorizedException('Host device token required');
    }
    const row = this.db.connection
      .prepare('SELECT id FROM hosts WHERE device_token = ?')
      .get(token) as { id: string } | undefined;
    if (!row) {
      throw new UnauthorizedException('Invalid host device token');
    }
    req.hostId = row.id;
    req.deviceToken = token;
    return true;
  }
}
