import { IsString, MaxLength } from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';

export class OAuthRelayExchangeDto {
  @ApiProperty({ description: 'One-time code from the OAuth relay redirect' })
  @IsString()
  @MaxLength(128)
  code: string;

  @ApiProperty({ description: 'PKCE-style verifier the coop host kept in its browser tab' })
  @IsString()
  @MaxLength(128)
  verifier: string;
}
