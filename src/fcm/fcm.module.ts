import { Module } from '@nestjs/common';
import { HostsModule } from '../hosts/hosts.module';
import { FcmService } from './fcm.service';

@Module({
  imports: [HostsModule],
  providers: [FcmService],
  exports: [FcmService],
})
export class FcmModule {}
