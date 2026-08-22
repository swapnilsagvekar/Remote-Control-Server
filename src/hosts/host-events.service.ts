import { Injectable } from '@nestjs/common';
import { EventEmitter } from 'events';
import { AccessFlagsRow } from '../database/database.service';

export type PolicyUpdatedPayload = {
  hostId: string;
  name: string;
  access: AccessFlagsRow;
  blockedPackages: string[];
};

@Injectable()
export class HostEventsService {
  private readonly bus = new EventEmitter();

  emitPolicyUpdated(payload: PolicyUpdatedPayload) {
    this.bus.emit('policy.updated', payload);
    // keep legacy event for older Host builds
    this.bus.emit('access.updated', payload);
  }

  onPolicyUpdated(listener: (payload: PolicyUpdatedPayload) => void) {
    this.bus.on('policy.updated', listener);
    return () => this.bus.off('policy.updated', listener);
  }

  onAccessUpdated(listener: (payload: PolicyUpdatedPayload) => void) {
    this.bus.on('access.updated', listener);
    return () => this.bus.off('access.updated', listener);
  }
}
