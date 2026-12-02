import {
  IsEmail,
  IsString,
  IsBoolean,
  MinLength,
  MaxLength,
  Matches,
  IsIn,
  IsOptional,
} from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';
import { COOP_SLUG_PATTERN } from '@opencoop/shared';
import { IsNotReservedCoopSlug } from '../../../common/decorators/is-not-reserved-coop-slug.decorator';
import { IsCountryCode } from '../../../common/decorators/is-country-code.decorator';

export class OnboardingDto {
  @ApiProperty({ example: 'admin@mycoop.be' })
  @IsEmail()
  email: string;

  @ApiProperty({ example: 'Securepass1', minLength: 8, maxLength: 128 })
  @IsString()
  @MinLength(8)
  @MaxLength(128)
  @Matches(/^(?=.*[a-z])(?=.*[A-Z])(?=.*\d).+$/, {
    message:
      'Password must contain at least one lowercase letter, one uppercase letter, and one digit',
  })
  password: string;

  @ApiProperty({ example: 'My Cooperative' })
  @IsString()
  @MinLength(2)
  @MaxLength(100)
  coopName: string;

  @ApiProperty({ example: 'my-cooperative' })
  @IsString()
  @MinLength(3)
  @MaxLength(50)
  @Matches(COOP_SLUG_PATTERN, {
    message: 'Slug must be lowercase letters, numbers, and dashes only',
  })
  @IsNotReservedCoopSlug()
  coopSlug: string;

  @ApiProperty({
    example: 'essentials',
    enum: ['essentials', 'professional'],
    required: false,
    description:
      'Plan named by the pricing link. Ignored for the plan itself: every new coop starts a 30-day Essentials trial. FREE is not available for self-signup.',
  })
  @IsOptional()
  @IsString()
  // Only FREE is refused (any case). Every other value, known or not, starts the
  // Essentials trial in AuthService.onboard.
  @Matches(/^(?!free$)/i, { message: 'The Free plan is no longer available for new cooperatives' })
  plan?: string;

  @ApiProperty({ example: 'yearly', enum: ['monthly', 'yearly'], required: false })
  @IsOptional()
  @IsIn(['monthly', 'yearly'])
  billingPeriod?: 'monthly' | 'yearly';

  @ApiProperty({
    example: 'BE',
    required: false,
    description: 'ISO 3166-1 alpha-2 country code of the cooperative. Defaults to BE.',
  })
  @IsCountryCode()
  country?: string;

  @ApiProperty({ example: 'John Doe', required: false })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  name?: string;

  @ApiProperty({ example: 'nl', required: false })
  @IsOptional()
  @IsString()
  preferredLanguage?: string;

  @ApiProperty({ example: true, description: 'Must accept platform terms and conditions' })
  @IsBoolean()
  termsAccepted: boolean;

  @ApiProperty({
    example: true,
    description:
      'Must accept the data processing agreement (DPA) and declare authority to bind the cooperative',
  })
  @IsBoolean()
  dpaAccepted: boolean;
}
