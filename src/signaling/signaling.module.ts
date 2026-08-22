import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { FcmModule } from '../fcm/fcm.module';
import { HostsModule } from '../hosts/hosts.module';
import { SignalingGateway } from './signaling.gateway';

@Module({
  imports: [AuthModule, HostsModule, FcmModule],
  providers: [SignalingGateway],
})
export class SignalingModule {}
