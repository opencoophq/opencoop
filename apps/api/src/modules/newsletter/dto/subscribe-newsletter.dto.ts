import { ApiProperty } from '@nestjs/swagger';
import { Equals, IsEmail, IsIn, IsOptional, IsString, MaxLength } from 'class-validator';

export const NEWSLETTER_LOCALES = ['nl', 'en', 'fr', 'de'] as const;
export type NewsletterLocale = (typeof NEWSLETTER_LOCALES)[number];

/** Where the form sits: under a guide or in the site footer (Brevo attribute SOURCE). */
export const NEWSLETTER_SOURCES = ['website-gids', 'website-footer'] as const;
export type NewsletterSource = (typeof NEWSLETTER_SOURCES)[number];

export class SubscribeNewsletterDto {
  @ApiProperty({ example: 'ada@example.com' })
  @IsEmail()
  @MaxLength(254)
  email: string;

  @ApiProperty({ example: 'Ada', required: false })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  firstName?: string;

  @ApiProperty({ example: true, description: 'The consent box. Must be true.' })
  @Equals(true)
  consent: true;

  @ApiProperty({ example: 'nl', enum: NEWSLETTER_LOCALES })
  @IsIn(NEWSLETTER_LOCALES)
  locale: NewsletterLocale;

  @ApiProperty({ example: 'website-footer', enum: NEWSLETTER_SOURCES })
  @IsIn(NEWSLETTER_SOURCES)
  source: NewsletterSource;
}
