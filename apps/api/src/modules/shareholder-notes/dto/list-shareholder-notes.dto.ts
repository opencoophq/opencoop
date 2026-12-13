import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsInt, IsOptional, IsString, Max, MaxLength, Min } from 'class-validator';
import { NOTES_PAGE_MAX } from '../shareholder-notes.service';

export class ListShareholderNotesDto {
  @ApiPropertyOptional({ minimum: 1, maximum: NOTES_PAGE_MAX, default: 50 })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(NOTES_PAGE_MAX)
  limit?: number;

  @ApiPropertyOptional({ description: 'nextCursor of the previous page' })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  cursor?: string;
}
