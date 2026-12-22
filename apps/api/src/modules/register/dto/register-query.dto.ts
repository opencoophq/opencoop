import { ApiProperty } from '@nestjs/swagger';
import { IsIn, IsISO8601, IsOptional, IsString, Matches, MaxLength } from 'class-validator';

const DAY = /^\d{4}-\d{2}-\d{2}$/;

/** Query of GET register and GET register/entries. */
export class RegisterAsOfQueryDto {
  @ApiProperty({
    required: false,
    description: 'Register day YYYY-MM-DD. Default: today in Brussels.',
  })
  @IsOptional()
  @Matches(DAY, { message: 'asOf must be a day in the form YYYY-MM-DD' })
  asOf?: string;

  @ApiProperty({
    required: false,
    description: 'ISO instant. Only entries recorded on or before it count. Default: now.',
  })
  @IsOptional()
  @IsISO8601({ strict: true })
  knownAt?: string;
}

export class RegisterHoldingsQueryDto extends RegisterAsOfQueryDto {
  // A string, not a boolean: enableImplicitConversion turns "false" into true.
  @ApiProperty({ required: false, enum: ['true', 'false'] })
  @IsOptional()
  @IsIn(['true', 'false'])
  includeFormerMembers?: string;
}

export class RegisterEntriesQueryDto extends RegisterAsOfQueryDto {
  @ApiProperty({ required: false, description: 'Only entries where this member is a party.' })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  shareholderId?: string;
}

export const EXTRACT_LOCALES = ['nl', 'fr', 'de', 'en'] as const;

export class RegisterExtractQueryDto {
  @ApiProperty({
    required: false,
    description: 'Register day YYYY-MM-DD. Default: today in Brussels.',
  })
  @IsOptional()
  @Matches(DAY, { message: 'asOf must be a day in the form YYYY-MM-DD' })
  asOf?: string;

  @ApiProperty({ required: false, enum: EXTRACT_LOCALES })
  @IsOptional()
  @IsIn(EXTRACT_LOCALES)
  locale?: (typeof EXTRACT_LOCALES)[number];

  @ApiProperty({
    required: false,
    description: 'Member extract for this member; absent: full register.',
  })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  shareholderId?: string;
}

export class VerifyExtractQueryDto {
  @ApiProperty({ description: 'SHA-256 fingerprint printed on the extract (64 hex characters).' })
  @Matches(/^[0-9a-fA-F]{64}$/, { message: 'hash must be 64 hexadecimal characters' })
  hash!: string;
}
