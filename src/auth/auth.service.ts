import {
  ConflictException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import * as bcrypt from 'bcrypt';
import { randomUUID } from 'crypto';
import { DatabaseService } from '../database/database.service';
import { LoginDto, RegisterDto } from './dto/auth.dto';

@Injectable()
export class AuthService {
  constructor(
    private readonly db: DatabaseService,
    private readonly jwt: JwtService,
  ) {}

  register(dto: RegisterDto) {
    const existing = this.db.connection
      .prepare('SELECT id FROM users WHERE username = ?')
      .get(dto.username);
    if (existing) {
      throw new ConflictException('Username already taken');
    }
    const id = randomUUID();
    const passwordHash = bcrypt.hashSync(dto.password, 10);
    const createdAt = new Date().toISOString();
    this.db.connection
      .prepare(
        'INSERT INTO users (id, username, password_hash, created_at) VALUES (?, ?, ?, ?)',
      )
      .run(id, dto.username, passwordHash, createdAt);
    return this.tokenFor(id, dto.username);
  }

  login(dto: LoginDto) {
    const row = this.db.connection
      .prepare(
        'SELECT id, username, password_hash FROM users WHERE username = ?',
      )
      .get(dto.username) as
      { id: string; username: string; password_hash: string } | undefined;
    if (!row || !bcrypt.compareSync(dto.password, row.password_hash)) {
      throw new UnauthorizedException('Invalid credentials');
    }
    return this.tokenFor(row.id, row.username);
  }

  private tokenFor(userId: string, username: string) {
    const accessToken = this.jwt.sign({
      sub: userId,
      username,
      role: 'master',
    });
    return { accessToken, userId, username };
  }
}
