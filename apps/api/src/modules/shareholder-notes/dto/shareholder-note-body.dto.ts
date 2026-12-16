import { ApiProperty } from '@nestjs/swagger';
import { Allow } from 'class-validator';

/**
 * Body of POST and PATCH. `@Allow` keeps the field through the global whitelist; the
 * service checks it (string, 1-4000 characters after trimming) so a bad body always
 * answers 400 with code NOTE_BODY_INVALID. Unknown fields are still refused.
 */
export class ShareholderNoteBodyDto {
  @ApiProperty({ description: 'Plain text, 1-4000 characters after trimming' })
  @Allow()
  body!: unknown;
}
