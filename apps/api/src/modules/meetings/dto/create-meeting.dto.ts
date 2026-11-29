import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsEnum,
  IsString,
  IsDateString,
  IsOptional,
  IsInt,
  Min,
  IsArray,
  IsISO8601,
  Matches,
} from 'class-validator';
import { MeetingType, MeetingFormat, VotingWeight } from '@opencoop/database';

export class CreateMeetingDto {
  @ApiProperty({ enum: MeetingType })
  @IsEnum(MeetingType)
  type!: MeetingType;

  @ApiProperty()
  @IsString()
  title!: string;

  @ApiProperty()
  @IsDateString()
  scheduledAt!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(15)
  durationMinutes?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  location?: string;

  @ApiProperty({ enum: MeetingFormat })
  @IsEnum(MeetingFormat)
  format!: MeetingFormat;

  @ApiPropertyOptional({ enum: VotingWeight })
  @IsOptional()
  @IsEnum(VotingWeight)
  votingWeight?: VotingWeight;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(1)
  maxProxiesPerPerson?: number;

  @ApiPropertyOptional({ type: [Number] })
  @IsOptional()
  @IsArray()
  reminderDaysBefore?: number[];

  @ApiPropertyOptional({
    description:
      'Override the default convocation email subject. Leave null to use the system template.',
  })
  @IsOptional()
  @IsString()
  customSubject?: string | null;

  @ApiPropertyOptional({
    description:
      'HTML body that replaces the default convocation intro. Supports {{rsvpUrl}}, {{shareholderName}}, {{meetingTitle}}, {{meetingDate}}, {{meetingLocation}}, {{agendaList}} placeholders.',
  })
  @IsOptional()
  @IsString()
  customBody?: string | null;

  @ApiPropertyOptional({
    description:
      'Record date (peildatum) for vote weights, YYYY-MM-DD. null = the meeting day. See docs/meetings/voting-cap.md.',
    nullable: true,
    example: '2026-05-01',
  })
  @IsOptional()
  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'recordDate must be YYYY-MM-DD' })
  @IsISO8601({ strict: true })
  recordDate?: string | null;
}
