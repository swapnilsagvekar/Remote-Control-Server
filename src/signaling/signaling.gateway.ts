import {
  ConnectedSocket,
  MessageBody,
  OnGatewayConnection,
  OnGatewayDisconnect,
  OnGatewayInit,
  SubscribeMessage,
  WebSocketGateway,
  WebSocketServer,
} from '@nestjs/websockets';
import { JwtService } from '@nestjs/jwt';
import { Logger } from '@nestjs/common';
import { Server, Socket } from 'socket.io';
import { FcmService } from '../fcm/fcm.service';
import { HostsService } from '../hosts/hosts.service';
import { HostEventsService } from '../hosts/host-events.service';

type ClientMeta = {
  role: 'master' | 'host';
  userId?: string;
  hostId?: string;
};

type ActiveSession = {
  masterUserId: string;
  masterSocketId: string;
  hostId: string;
  lastActivityAt: number;
};

@WebSocketGateway({
  cors: { origin: true },
  path: '/ws',
  maxHttpBufferSize: 2e6,
})
export class SignalingGateway
  implements OnGatewayConnection, OnGatewayDisconnect, OnGatewayInit
{
  @WebSocketServer()
  server!: Server;

  private readonly log = new Logger(SignalingGateway.name);
  private meta = new Map<string, ClientMeta>();
  private sessions = new Map<string, ActiveSession>();
  private idleTimer: ReturnType<typeof setInterval> | null = null;

  constructor(
    private readonly jwt: JwtService,
    private readonly hosts: HostsService,
    private readonly hostEvents: HostEventsService,
    private readonly fcm: FcmService,
  ) {}

  private idleMs() {
    return Number(process.env.SESSION_IDLE_MS ?? 1_800_000);
  }

  afterInit() {
    this.hostEvents.onPolicyUpdated((payload) => {
      this.server.to(`host:${payload.hostId}`).emit('policy.updated', payload);
      this.server.to(`host:${payload.hostId}`).emit('access.updated', payload);
      if (!payload.access.screenShare) {
        this.endSessionForHost(payload.hostId, 'screenShare disabled');
      }
    });
    this.idleTimer = setInterval(() => this.sweepIdleSessions(), 30_000);
  }

  private touchSession(hostId: string) {
    const s = this.sessions.get(hostId);
    if (s) s.lastActivityAt = Date.now();
  }

  private sweepIdleSessions() {
    const limit = this.idleMs();
    const now = Date.now();
    for (const [hostId, session] of this.sessions) {
      if (now - session.lastActivityAt >= limit) {
        this.log.log(`Idle timeout for host ${hostId}`);
        this.endSessionForHost(hostId, 'idle timeout');
      }
    }
  }

  handleConnection(client: Socket) {
    try {
      const auth = client.handshake.auth ?? {};
      const header = client.handshake.headers.authorization;
      const bearer =
        typeof header === 'string' && header.startsWith('Bearer ')
          ? header.slice(7)
          : undefined;
      const token = (auth.token as string | undefined) ?? bearer;

      if (!token) {
        client.disconnect(true);
        return;
      }

      try {
        const payload = this.jwt.verify<{
          sub: string;
          role?: string;
        }>(token);
        if (payload.role === 'master' || payload.sub) {
          this.meta.set(client.id, {
            role: 'master',
            userId: payload.sub,
          });
          client.join(`master:${payload.sub}`);
          return;
        }
      } catch {
        // fall through
      }

      const host = this.hosts.findByDeviceToken(token);
      if (!host) {
        client.disconnect(true);
        return;
      }
      this.meta.set(client.id, { role: 'host', hostId: host.id });
      client.join(`host:${host.id}`);
      if (host.owner_user_id) {
        this.server.to(`master:${host.owner_user_id}`).emit('host.online', {
          hostId: host.id,
          name: host.name,
        });
      }
    } catch {
      client.disconnect(true);
    }
  }

  handleDisconnect(client: Socket) {
    const m = this.meta.get(client.id);
    this.meta.delete(client.id);
    if (!m) return;
    if (m.role === 'master' && m.userId) {
      for (const [hostId, session] of this.sessions) {
        if (session.masterSocketId === client.id) {
          this.endSessionForHost(hostId, 'master disconnected');
        }
      }
    } else if (m.role === 'host' && m.hostId) {
      if (this.sessions.has(m.hostId)) {
        this.endSessionForHost(m.hostId, 'host disconnected');
      }
    }
  }

  @SubscribeMessage('session.request')
  async onSessionRequest(
    @ConnectedSocket() client: Socket,
    @MessageBody() body: { hostId: string },
  ) {
    const m = this.meta.get(client.id);
    if (!m || m.role !== 'master' || !m.userId || !body?.hostId) return;

    const owned = this.hosts.findOwnedForSession(m.userId, body.hostId);
    if (!owned) {
      client.emit('session.error', {
        hostId: body.hostId,
        message: 'Host not found or not owned',
      });
      return;
    }
    if (!owned.access.screenShare) {
      client.emit('session.error', {
        hostId: body.hostId,
        message: 'screenShare is disabled',
      });
      return;
    }

    this.sessions.set(body.hostId, {
      masterUserId: m.userId,
      masterSocketId: client.id,
      hostId: body.hostId,
      lastActivityAt: Date.now(),
    });

    const payload = {
      hostId: body.hostId,
      masterUserId: m.userId,
    };
    this.server.to(`host:${body.hostId}`).emit('session.request', payload);

    await this.fcm.sendWake(body.hostId, {
      type: 'session.request',
      hostId: body.hostId,
      masterUserId: m.userId,
    });
  }

  @SubscribeMessage('session.accept')
  onSessionAccept(
    @ConnectedSocket() client: Socket,
    @MessageBody() body: { hostId?: string; masterUserId?: string },
  ) {
    const m = this.meta.get(client.id);
    if (!m || m.role !== 'host' || !m.hostId) return;

    const hostId = m.hostId;
    const access = this.hosts.getAccess(hostId);
    if (!access?.screenShare) {
      client.emit('session.error', {
        hostId,
        message: 'screenShare is disabled',
      });
      this.endSessionForHost(hostId, 'screenShare disabled');
      return;
    }

    const session = this.sessions.get(hostId);
    const masterUserId = body?.masterUserId ?? session?.masterUserId;
    if (!masterUserId) return;

    if (!session) {
      this.sessions.set(hostId, {
        masterUserId,
        masterSocketId: '',
        hostId,
        lastActivityAt: Date.now(),
      });
    } else {
      this.touchSession(hostId);
    }

    this.server.to(`master:${masterUserId}`).emit('session.accept', {
      hostId,
    });
  }

  @SubscribeMessage('session.end')
  onSessionEnd(
    @ConnectedSocket() client: Socket,
    @MessageBody() body: { hostId?: string; masterUserId?: string },
  ) {
    const m = this.meta.get(client.id);
    if (!m) return;
    if (m.role === 'master' && body?.hostId) {
      this.endSessionForHost(body.hostId, 'master ended');
    } else if (m.role === 'host' && m.hostId) {
      this.endSessionForHost(m.hostId, 'host ended');
    }
  }

  @SubscribeMessage('frame')
  onFrame(
    @ConnectedSocket() client: Socket,
    @MessageBody() body: Buffer | { hostId?: string; data?: Buffer } | unknown,
  ) {
    const m = this.meta.get(client.id);
    if (!m || m.role !== 'host' || !m.hostId) return;

    const session = this.sessions.get(m.hostId);
    if (!session) return;
    this.touchSession(m.hostId);

    let jpeg: Buffer | null = null;
    if (Buffer.isBuffer(body)) {
      jpeg = body;
    } else if (body instanceof ArrayBuffer) {
      jpeg = Buffer.from(body);
    } else if (ArrayBuffer.isView(body)) {
      jpeg = Buffer.from(body.buffer, body.byteOffset, body.byteLength);
    } else if (body && typeof body === 'object' && 'data' in (body as object)) {
      const data = (body as { data: unknown }).data;
      if (Buffer.isBuffer(data)) jpeg = data;
      else if (data instanceof ArrayBuffer) jpeg = Buffer.from(data);
    }

    if (!jpeg || jpeg.length === 0) return;

    this.server
      .to(`master:${session.masterUserId}`)
      .emit('frame', { hostId: m.hostId }, jpeg);
  }

  @SubscribeMessage('input')
  onInput(
    @ConnectedSocket() client: Socket,
    @MessageBody()
    body: {
      hostId: string;
      type: string;
      xNorm?: number;
      yNorm?: number;
      x2Norm?: number;
      y2Norm?: number;
      durationMs?: number;
    },
  ) {
    const m = this.meta.get(client.id);
    if (!m || m.role !== 'master' || !m.userId || !body?.hostId) return;
    const session = this.sessions.get(body.hostId);
    if (!session || session.masterUserId !== m.userId) {
      client.emit('session.error', {
        hostId: body.hostId,
        message: 'No active session',
      });
      return;
    }
    this.touchSession(body.hostId);
    this.server.to(`host:${body.hostId}`).emit('input', body);
  }

  @SubscribeMessage('command.stopApps')
  onStopApps(
    @ConnectedSocket() client: Socket,
    @MessageBody() body: { hostId: string; packages: string[] },
  ) {
    const m = this.meta.get(client.id);
    if (!m || m.role !== 'master' || !m.userId || !body?.hostId) return;
    const session = this.sessions.get(body.hostId);
    if (!session || session.masterUserId !== m.userId) {
      client.emit('session.error', {
        hostId: body.hostId,
        message: 'No active session',
      });
      return;
    }
    this.touchSession(body.hostId);
    this.server.to(`host:${body.hostId}`).emit('command.stopApps', body);
  }

  private asBuffer(body: unknown): Buffer | null {
    if (Buffer.isBuffer(body)) return body;
    if (body instanceof ArrayBuffer) return Buffer.from(body);
    if (ArrayBuffer.isView(body)) {
      return Buffer.from(body.buffer, body.byteOffset, body.byteLength);
    }
    if (body && typeof body === 'object' && 'data' in (body as object)) {
      const data = (body as { data: unknown }).data;
      if (Buffer.isBuffer(data)) return data;
      if (data instanceof ArrayBuffer) return Buffer.from(data);
    }
    return null;
  }

  @SubscribeMessage('audio')
  onAudio(@ConnectedSocket() client: Socket, @MessageBody() body: unknown) {
    const m = this.meta.get(client.id);
    if (!m || m.role !== 'host' || !m.hostId) return;
    const session = this.sessions.get(m.hostId);
    if (!session) return;
    this.touchSession(m.hostId);
    const buf = this.asBuffer(body);
    if (!buf || buf.length === 0) return;
    this.server
      .to(`master:${session.masterUserId}`)
      .emit('audio', { hostId: m.hostId }, buf);
  }

  @SubscribeMessage('command.unlock')
  onUnlock(
    @ConnectedSocket() client: Socket,
    @MessageBody() body: { hostId: string },
  ) {
    const m = this.meta.get(client.id);
    if (!m || m.role !== 'master' || !m.userId || !body?.hostId) return;
    const session = this.sessions.get(body.hostId);
    if (!session || session.masterUserId !== m.userId) {
      client.emit('session.error', {
        hostId: body.hostId,
        message: 'No active session',
      });
      return;
    }
    this.touchSession(body.hostId);
    this.server.to(`host:${body.hostId}`).emit('command.unlock', body);
  }

  @SubscribeMessage('command.wake')
  onWake(
    @ConnectedSocket() client: Socket,
    @MessageBody() body: { hostId: string },
  ) {
    const m = this.meta.get(client.id);
    if (!m || m.role !== 'master' || !m.userId || !body?.hostId) return;
    const session = this.sessions.get(body.hostId);
    if (!session || session.masterUserId !== m.userId) {
      client.emit('session.error', {
        hostId: body.hostId,
        message: 'No active session',
      });
      return;
    }
    this.touchSession(body.hostId);
    this.server.to(`host:${body.hostId}`).emit('command.wake', body);
  }

  @SubscribeMessage('host.status')
  onHostStatus(
    @ConnectedSocket() client: Socket,
    @MessageBody() body: { locked?: boolean },
  ) {
    const m = this.meta.get(client.id);
    if (!m || m.role !== 'host' || !m.hostId) return;
    const owner = this.hosts.getOwnerUserId(m.hostId);
    if (!owner) return;
    this.server.to(`master:${owner}`).emit('host.status', {
      hostId: m.hostId,
      locked: Boolean(body?.locked),
    });
  }

  private endSessionForHost(hostId: string, _reason: string) {
    const session = this.sessions.get(hostId);
    this.sessions.delete(hostId);
    if (!session) {
      this.server.to(`host:${hostId}`).emit('session.end', { hostId });
      return;
    }
    this.server.to(`host:${hostId}`).emit('session.end', { hostId });
    this.server.to(`master:${session.masterUserId}`).emit('session.end', {
      hostId,
    });
  }
}
