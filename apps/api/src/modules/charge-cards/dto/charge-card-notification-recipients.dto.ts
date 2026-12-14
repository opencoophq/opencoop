import { ApiProperty } from '@nestjs/swagger';
import { IsBoolean, IsString, MaxLength } from 'class-validator';

export class AddChargeCardNotificationRecipientDto {
  // Format is checked in the service, so the client gets one error code
  // (INVALID_EMAIL) instead of a class-validator message list.
  @ApiProperty({ description: 'Recipient email address', example: 'meldingen@example.com' })
  @IsString()
  @MaxLength(320)
  email: string;
}

export class SetEnabledDto {
  @ApiProperty({ description: 'On or off' })
  @IsBoolean()
  enabled: boolean;
}
