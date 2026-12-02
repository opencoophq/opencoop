import { ApiProperty } from '@nestjs/swagger';
import { IsStrictBoolean } from '../../../common/decorators/is-strict-boolean.decorator';

export class SetCoopAliasDto {
  @ApiProperty({ description: 'Switch the <slug>.opencoop.be alias on or off' })
  @IsStrictBoolean()
  enabled!: boolean;
}
