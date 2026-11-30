import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsArray, IsBoolean, IsEnum, IsOptional, IsString, ValidateNested } from 'class-validator';
import { Type } from 'class-transformer';
import { VoteChoice } from '@opencoop/database';

export class RecordVoteDto {
  @ApiProperty()
  @IsString()
  shareholderId!: string;

  @ApiProperty({ enum: VoteChoice })
  @IsEnum(VoteChoice)
  choice!: VoteChoice;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  castViaProxyId?: string;

  @ApiPropertyOptional({
    description:
      'Must be true to replace a vote the member already has; otherwise 409 VOTE_EXISTS.',
  })
  @IsOptional()
  @IsBoolean()
  replaceExisting?: boolean;
}

export class BulkRecordVotesDto {
  @ApiProperty({ type: [RecordVoteDto] })
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => RecordVoteDto)
  votes!: RecordVoteDto[];
}
