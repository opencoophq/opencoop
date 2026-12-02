import { ApiProperty } from '@nestjs/swagger';
import { IsBoolean } from 'class-validator';

export class SetCoopAliasDto {
  @ApiProperty({ description: 'Switch the <slug>.opencoop.be alias on or off' })
  @IsBoolean()
  enabled!: boolean;
}
