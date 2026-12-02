import { IsString, IsBoolean, IsOptional, Matches, MaxLength, MinLength } from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';
import { COOP_SLUG_PATTERN } from '@opencoop/shared';
import { IsNotReservedCoopSlug } from '../../../common/decorators/is-not-reserved-coop-slug.decorator';
import { IsCountryCode } from '../../../common/decorators/is-country-code.decorator';

export class CreateCoopDto {
  @ApiProperty({ example: 'my-coop' })
  @IsString()
  @MinLength(3)
  @MaxLength(50)
  @Matches(COOP_SLUG_PATTERN, {
    message: 'Slug must be lowercase letters, numbers, and single dashes only',
  })
  @IsNotReservedCoopSlug()
  slug: string;

  @ApiProperty({ example: 'My Cooperative' })
  @IsString()
  @MinLength(2)
  @MaxLength(100)
  name: string;

  @ApiProperty({
    example: '001',
    description: 'Unique 3-digit prefix for OGM codes (auto-generated if not provided)',
    required: false,
  })
  @IsOptional()
  @IsString()
  @Matches(/^\d{3}$/, { message: 'OGM prefix must be exactly 3 digits' })
  ogmPrefix?: string;

  @ApiProperty({ example: true, required: false })
  @IsOptional()
  @IsBoolean()
  requiresApproval?: boolean;

  @ApiProperty({ example: true, required: false })
  @IsOptional()
  @IsBoolean()
  emailEnabled?: boolean;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsBoolean()
  pontoEnabled?: boolean;

  @ApiProperty({
    example: 'BE',
    required: false,
    description: 'ISO 3166-1 alpha-2 country code. Defaults to BE.',
  })
  @IsOptional()
  @IsCountryCode()
  country?: string;
}
