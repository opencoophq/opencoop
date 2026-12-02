import { IsString, MaxLength } from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';

export class OAuthRelayTicketDto {
  @ApiProperty({ description: 'Single-use confirmation ticket from the OAuth relay' })
  @IsString()
  @MaxLength(128)
  ticket: string;
}
