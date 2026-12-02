import { ApiProperty } from '@nestjs/swagger';
import { IsString, MaxLength } from 'class-validator';

export class RegisterCustomDomainDto {
  @ApiProperty({ description: 'The coop subdomain, for example leden.example.be' })
  @IsString()
  @MaxLength(253)
  host!: string;
}
