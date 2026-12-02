import { IsOptional } from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';
import { UpdateCoopDto } from '../../coops/dto/update-coop.dto';
import { IsCountryCode } from '../../../common/decorators/is-country-code.decorator';

/**
 * PUT /system/coops/:id: the coop settings plus the fields only a system
 * admin may change. The coop-admin route keeps UpdateCoopDto, so the global
 * ValidationPipe (forbidNonWhitelisted) refuses these fields there.
 */
export class SystemUpdateCoopDto extends UpdateCoopDto {
  @ApiProperty({
    example: 'BE',
    required: false,
    description: 'ISO 3166-1 alpha-2 country code. Picks the alias zone (BE: .be, other: .eu).',
  })
  @IsOptional()
  @IsCountryCode()
  country?: string;
}
