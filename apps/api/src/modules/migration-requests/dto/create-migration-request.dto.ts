import { ApiProperty } from '@nestjs/swagger';
import {
  IsEmail,
  IsIn,
  IsOptional,
  IsString,
  MaxLength,
  MinLength,
  ValidateIf,
} from 'class-validator';

/** Topics of the contact page ("Plan een gesprek"). Absent = the migration form. */
export const CONTACT_TOPICS = ['demo', 'migration', 'other'] as const;
export type ContactTopic = (typeof CONTACT_TOPICS)[number];

export class CreateMigrationRequestDto {
  @ApiProperty({ example: 'Jane Doe' })
  @IsString()
  @MinLength(1)
  @MaxLength(200)
  name: string;

  @ApiProperty({ example: 'jane@example.com' })
  @IsEmail()
  email: string;

  @ApiProperty({ example: 'My Cooperative' })
  @IsString()
  @MinLength(1)
  @MaxLength(200)
  coopName: string;

  @ApiProperty({ example: '50-100', required: false })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  estimatedShareholders?: string;

  @ApiProperty({ example: 'Excel spreadsheets', required: false })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  currentSystem?: string;

  @ApiProperty({
    example: 'demo',
    required: false,
    enum: CONTACT_TOPICS,
    description: 'Set by the contact page. The migration form leaves it out.',
  })
  @IsOptional()
  @IsIn(CONTACT_TOPICS)
  topic?: ContactTopic;

  @ApiProperty({
    example: 'We have 5 years of shareholder data in Excel...',
    description: 'Required for the migration form, optional for a contact request (topic set).',
  })
  @ValidateIf((dto: CreateMigrationRequestDto) => !dto.topic || dto.message !== undefined)
  @IsString()
  @MinLength(1)
  @MaxLength(5000)
  message?: string;

  @ApiProperty({ example: 'en', required: false })
  @IsOptional()
  @IsString()
  locale?: string;
}
