import { IsBoolean, IsEnum, IsOptional } from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';
import { PontoAutoMatchRule } from '@opencoop/database';

export class UpdatePontoSettingsDto {
  @ApiProperty({ required: false })
  @IsOptional()
  @IsBoolean()
  autoMatchPayments?: boolean;

  @ApiProperty({ required: false, enum: PontoAutoMatchRule })
  @IsOptional()
  @IsEnum(PontoAutoMatchRule)
  autoMatchRule?: PontoAutoMatchRule;
}

export class UpdatePontoAccountDto {
  @ApiProperty()
  @IsBoolean()
  syncEnabled!: boolean;
}
