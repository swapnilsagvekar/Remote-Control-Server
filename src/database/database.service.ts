import { Injectable, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
// eslint-disable-next-line @typescript-eslint/no-require-imports
const Database = require('better-sqlite3') as typeof import('better-sqlite3');
import * as fs from 'fs';
import * as path from 'path';

export type AccessFlagsRow = {
  screenShare: boolean;
  remoteControl: boolean;
  stopApps: boolean;
  appLock: boolean;
  audio: boolean;
  remoteUnlock: boolean;
};

export const DEFAULT_ACCESS: AccessFlagsRow = {
  screenShare: true,
  remoteControl: false,
  stopApps: false,
  appLock: false,
  audio: false,
  remoteUnlock: false,
};

@Injectable()
export class DatabaseService implements OnModuleInit, OnModuleDestroy {
  private db!: import('better-sqlite3').Database;

  onModuleInit() {
    const dbPath = process.env.DATABASE_PATH ?? './data/remote-control.sqlite';
    fs.mkdirSync(path.dirname(path.resolve(dbPath)), { recursive: true });
    this.db = new Database(dbPath);
    this.db.pragma('journal_mode = WAL');
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS users (
        id TEXT PRIMARY KEY,
        username TEXT NOT NULL UNIQUE,
        password_hash TEXT NOT NULL,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS hosts (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        owner_user_id TEXT,
        device_token TEXT NOT NULL UNIQUE,
        pair_code TEXT NOT NULL UNIQUE,
        access_json TEXT NOT NULL,
        last_seen_at TEXT,
        created_at TEXT NOT NULL,
        FOREIGN KEY (owner_user_id) REFERENCES users(id)
      );

      CREATE INDEX IF NOT EXISTS idx_hosts_owner ON hosts(owner_user_id);
      CREATE INDEX IF NOT EXISTS idx_hosts_pair ON hosts(pair_code);
      CREATE INDEX IF NOT EXISTS idx_hosts_token ON hosts(device_token);
    `);
    this.ensureColumn(
      'hosts',
      'blocked_packages_json',
      "TEXT NOT NULL DEFAULT '[]'",
    );
    this.ensureColumn('hosts', 'fcm_token', 'TEXT');
    this.ensureColumn('hosts', 'locked', 'INTEGER NOT NULL DEFAULT 0');
  }

  private ensureColumn(table: string, column: string, typeSql: string) {
    const cols = this.db.prepare(`PRAGMA table_info(${table})`).all() as {
      name: string;
    }[];
    if (!cols.some((c) => c.name === column)) {
      this.db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${typeSql}`);
    }
  }

  onModuleDestroy() {
    this.db?.close();
  }

  get connection(): import('better-sqlite3').Database {
    return this.db;
  }
}
