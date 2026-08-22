import { Module } from '@nestjs/common';
import { AuthModule } from './auth/auth.module';
import { DatabaseModule } from './database/database.module';
import { HostsModule } from './hosts/hosts.module';
import { SignalingModule } from './signaling/signaling.module';

@Module({
  imports: [DatabaseModule, AuthModule, HostsModule, SignalingModule],
})
export class AppModule {}
