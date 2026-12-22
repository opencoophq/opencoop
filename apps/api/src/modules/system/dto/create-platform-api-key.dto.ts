import { IsString, MinLength, MaxLength } from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';

/** A platform key takes a name only. Its scope is always READ_ONLY. */
export class CreatePlatformApiKeyDto {
  @ApiProperty({ example: 'Marcom reporting - read only' })
  @IsString()
  @MinLength(1)
  @MaxLength(100)
  name: string;
}
