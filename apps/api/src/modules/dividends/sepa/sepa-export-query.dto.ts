import { ApiProperty } from '@nestjs/swagger';
import { IsOptional, IsString } from 'class-validator';

/** Query of GET dividends/:id/sepa/pain001. The service checks the date itself. */
export class SepaExportQueryDto {
  @ApiProperty({
    required: false,
    description:
      'Requested execution date YYYY-MM-DD, today or later in Brussels. Default: the ' +
      'period payment date when it is today or later, else today.',
  })
  @IsOptional()
  @IsString()
  executionDate?: string;
}
