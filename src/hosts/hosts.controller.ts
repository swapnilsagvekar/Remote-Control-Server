import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import {
  FcmTokenDto,
  HeartbeatDto,
  PairHostDto,
  PatchHostDto,
  RegisterHostDto,
} from './dto/hosts.dto';
import { HostTokenGuard } from './host-token.guard';
import { HostsService } from './hosts.service';

@Controller('hosts')
export class HostsController {
  constructor(private readonly hosts: HostsService) {}

  @Post('register')
  register(@Body() dto: RegisterHostDto) {
    return this.hosts.register(dto);
  }

  @UseGuards(JwtAuthGuard)
  @Post('pair')
  pair(@Req() req: { user: { userId: string } }, @Body() dto: PairHostDto) {
    return this.hosts.pair(req.user.userId, dto.code);
  }

  @UseGuards(JwtAuthGuard)
  @Get()
  list(@Req() req: { user: { userId: string } }) {
    return this.hosts.listForOwner(req.user.userId);
  }

  @UseGuards(JwtAuthGuard)
  @Patch(':id')
  patch(
    @Req() req: { user: { userId: string } },
    @Param('id') id: string,
    @Body() dto: PatchHostDto,
  ) {
    return this.hosts.patch(req.user.userId, id, dto);
  }

  @UseGuards(JwtAuthGuard)
  @Delete(':id')
  remove(@Req() req: { user: { userId: string } }, @Param('id') id: string) {
    return this.hosts.remove(req.user.userId, id);
  }

  @UseGuards(HostTokenGuard)
  @Post('heartbeat')
  heartbeat(@Req() req: { hostId: string }, @Body() dto: HeartbeatDto) {
    return this.hosts.heartbeat(req.hostId, dto?.locked);
  }

  @UseGuards(HostTokenGuard)
  @Post('fcm-token')
  setFcmToken(@Req() req: { hostId: string }, @Body() dto: FcmTokenDto) {
    return this.hosts.setFcmToken(req.hostId, dto.token);
  }
}
