import { Module } from '@nestjs/common';
import { HostEventsService } from './host-events.service';
import { HostTokenGuard } from './host-token.guard';
import { HostsController } from './hosts.controller';
import { HostsService } from './hosts.service';

@Module({
  controllers: [HostsController],
  providers: [HostsService, HostTokenGuard, HostEventsService],
  exports: [HostsService, HostEventsService],
})
export class HostsModule {}
