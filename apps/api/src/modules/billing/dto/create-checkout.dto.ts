import { IsIn, IsOptional, IsString, Matches, MaxLength } from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export class CreateCheckoutDto {
  @ApiProperty({ enum: ['ESSENTIALS', 'PROFESSIONAL'] })
  @IsIn(['ESSENTIALS', 'PROFESSIONAL'])
  plan: 'ESSENTIALS' | 'PROFESSIONAL';

  @ApiProperty({ enum: ['MONTHLY', 'YEARLY'] })
  @IsIn(['MONTHLY', 'YEARLY'])
  billingPeriod: 'MONTHLY' | 'YEARLY';

  @ApiPropertyOptional({
    description:
      'Billing country, ISO 3166-1 alpha-2. Decides the VAT rate. Defaults to the coop country.',
    example: 'BE',
  })
  @IsOptional()
  @IsString()
  @Matches(/^[A-Za-z]{2}$/)
  country?: string;

  @ApiPropertyOptional({
    description:
      'EU VAT number. Outside BE, a VIES-valid number that a system admin approved for this coop gives reverse charge (0%); otherwise, or when empty, 21% BE VAT.',
    example: 'NL123456789B01',
  })
  @IsOptional()
  @IsString()
  @MaxLength(32)
  vatNumber?: string;
}
