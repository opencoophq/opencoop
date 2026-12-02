import { IsNotEmpty, IsString, MaxLength } from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';

/** The exact EU VAT number (non-BE) that gets reverse charge for this coop (#366). */
export class ReverseChargeApprovalDto {
  @ApiProperty({ example: 'NL123456789B01', description: 'EU VAT number with country prefix' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(32)
  vatNumber: string;
}
