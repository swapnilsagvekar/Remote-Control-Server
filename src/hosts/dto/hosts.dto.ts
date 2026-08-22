import { Type } from 'class-transformer';
import {
  IsArray,
  IsBoolean,
  IsObject,
  IsOptional,
  IsString,
  MinLength,
  ValidateNested,
} from 'class-validator';

export class AccessFlagsDto {
  @IsBoolean()
  screenShare!: boolean;

  @IsBoolean()
  remoteControl!: boolean;

  @IsBoolean()
  stopApps!: boolean;

  @IsBoolean()
  appLock!: boolean;

  @IsBoolean()
  audio!: boolean;

  @IsBoolean()
  remoteUnlock!: boolean;
}

export class RegisterHostDto {
  @IsOptional()
  @IsString()
  @MinLength(1)
  name?: string;
}

export class PairHostDto {
  @IsString()
  @MinLength(4)
  code!: string;
}

export class PatchHostDto {
  @IsOptional()
  @IsString()
  @MinLength(1)
  name?: string;

  @IsOptional()
  @IsObject()
  @ValidateNested()
  @Type(() => AccessFlagsDto)
  access?: AccessFlagsDto;

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  blockedPackages?: string[];
}

export class FcmTokenDto {
  @IsString()
  @MinLength(10)
  token!: string;
}

export class HeartbeatDto {
  @IsOptional()
  @IsBoolean()
  locked?: boolean;
}
