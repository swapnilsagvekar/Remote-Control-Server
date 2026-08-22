import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import * as fs from 'fs';
import * as path from 'path';
import { HostsService } from '../hosts/hosts.service';

@Injectable()
export class FcmService implements OnModuleInit {
  private readonly log = new Logger(FcmService.name);
  private messaging: {
    send: (msg: unknown) => Promise<string>;
  } | null = null;

  constructor(private readonly hosts: HostsService) {}

  onModuleInit() {
    const saPath = process.env.FIREBASE_SERVICE_ACCOUNT_PATH?.trim();
    if (!saPath) {
      this.log.warn(
        'FIREBASE_SERVICE_ACCOUNT_PATH not set — FCM wake disabled (WS-only)',
      );
      return;
    }
    const resolved = path.resolve(saPath);
    if (!fs.existsSync(resolved)) {
      this.log.warn(`Firebase SA file missing: ${resolved} — FCM disabled`);
      return;
    }
    try {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const admin =
        require('firebase-admin') as typeof import('firebase-admin');
      if (!admin.apps.length) {
        admin.initializeApp({
          credential: admin.credential.cert(resolved),
        });
      }
      this.messaging = admin.messaging();
      this.log.log('Firebase Admin initialized for FCM wake');
    } catch (e) {
      this.log.warn(`Firebase Admin init failed: ${(e as Error).message}`);
    }
  }

  async sendWake(
    hostId: string,
    data: { type: string; hostId: string; masterUserId: string },
  ): Promise<boolean> {
    const token = this.hosts.getFcmToken(hostId);
    if (!token) {
      this.log.debug(`No FCM token for host ${hostId}`);
      return false;
    }
    if (!this.messaging) {
      this.log.debug('FCM not configured — skip wake');
      return false;
    }
    try {
      await this.messaging.send({
        token,
        data: {
          type: data.type,
          hostId: data.hostId,
          masterUserId: data.masterUserId,
        },
        android: {
          priority: 'high',
        },
      });
      return true;
    } catch (e) {
      this.log.warn(`FCM send failed for ${hostId}: ${(e as Error).message}`);
      return false;
    }
  }
}
