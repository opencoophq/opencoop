import {
  IsString,
  IsBoolean,
  IsOptional,
  IsIn,
  IsInt,
  Min,
  Max,
  MaxLength,
  IsNumber,
  IsEnum,
  IsPositive,
  ValidateIf,
  IsArray,
  ArrayMaxSize,
  Matches,
} from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';
import { EcoPowerThresholdType, VotingCapBasis } from '@opencoop/database';

export class UpdateCoopDto {
  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  name?: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsBoolean()
  requiresApproval?: boolean;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  bankName?: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  bankIban?: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  bankBic?: string;

  @ApiProperty({
    required: false,
    description: 'Minimum holding period in months (0 = no restriction)',
  })
  @IsOptional()
  @IsInt()
  @Min(0)
  minimumHoldingPeriod?: number;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsBoolean()
  emailEnabled?: boolean;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsBoolean()
  pontoEnabled?: boolean;

  @ApiProperty({
    required: false,
    description: 'Email provider: null (platform), "smtp", or "graph"',
  })
  @IsOptional()
  @IsIn([null, 'smtp', 'graph'])
  emailProvider?: string | null;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  smtpHost?: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsInt()
  smtpPort?: number;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  smtpUser?: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  smtpPass?: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  smtpFrom?: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  graphClientId?: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  graphClientSecret?: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  graphTenantId?: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  graphFromEmail?: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsBoolean()
  ecoPowerEnabled?: boolean;

  @ApiProperty({ required: false, enum: EcoPowerThresholdType })
  @IsOptional()
  @ValidateIf((o) => o.ecoPowerMinThresholdType !== null)
  @IsEnum(EcoPowerThresholdType)
  ecoPowerMinThresholdType?: EcoPowerThresholdType | null;

  @ApiProperty({
    required: false,
    description: 'Minimum threshold value (euro amount or share count)',
  })
  @IsOptional()
  @ValidateIf((o) => o.ecoPowerMinThreshold !== null)
  @IsNumber()
  ecoPowerMinThreshold?: number | null;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsBoolean()
  volunteersEnabled?: boolean;

  @ApiProperty({
    required: false,
    description: 'Show the formal share register screens and PDF extracts (WVV 6:24/6:25).',
  })
  @IsOptional()
  @IsBoolean()
  formalRegisterEnabled?: boolean;

  @ApiProperty({
    required: false,
    description:
      'Statutory voting cap: nobody casts more than votingCapPercent of the votes (docs/meetings/voting-cap.md). Needs formalRegisterEnabled.',
  })
  @IsOptional()
  @IsBoolean()
  votingCapEnabled?: boolean;

  @ApiProperty({
    required: false,
    description: 'The voting cap in percent: more than 0, at most 100, 2 decimals.',
  })
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2, allowNaN: false, allowInfinity: false })
  @IsPositive()
  @Max(100)
  votingCapPercent?: number;

  @ApiProperty({ required: false, enum: VotingCapBasis })
  @IsOptional()
  @IsEnum(VotingCapBasis)
  votingCapBasis?: VotingCapBasis;

  @ApiProperty({
    required: false,
    description: "Count proxy votes together with the holder's own votes for the cap.",
  })
  @IsOptional()
  @IsBoolean()
  votingCapIncludesProxies?: boolean;

  @ApiProperty({
    required: false,
    description:
      'Art. 6:41 WVV: no vote on voting shares with an unpaid called contribution. Needs formalRegisterEnabled.',
  })
  @IsOptional()
  @IsBoolean()
  suspendVotesOnUnpaidCall?: boolean;

  @ApiProperty({
    required: false,
    description: 'Interest tags for volunteers. Empty uses the built-in defaults.',
    type: [String],
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(20)
  @IsString({ each: true })
  @MaxLength(40, { each: true })
  volunteerInterests?: string[];

  @ApiProperty({ required: false })
  @IsOptional()
  @IsBoolean()
  chargeCardsEnabled?: boolean;

  @ApiProperty({ required: false, description: 'Charge card fee incl. VAT (first card)' })
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0.01)
  chargeCardFee?: number;

  @ApiProperty({ required: false, description: 'Replacement fee incl. VAT (after loss or theft)' })
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0.01)
  chargeCardReplacementFee?: number;

  @ApiProperty({ required: false, description: 'VAT rate in percent; stored for later invoicing' })
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(100)
  chargeCardVatRate?: number;

  @ApiProperty({ required: false, description: 'Audience sync provider: null or "brevo"' })
  @IsOptional()
  @IsIn([null, 'brevo'])
  emailAudienceProvider?: string | null;

  @ApiProperty({ required: false, description: 'Brevo API key (write-only; encrypted at rest)' })
  @IsOptional()
  @IsString()
  brevoApiKey?: string;

  @ApiProperty({ required: false, description: 'Numeric Brevo list id' })
  @IsOptional()
  @IsString()
  @Matches(/^\d+$/, { message: 'Brevo list id must contain only digits' })
  brevoMembersListId?: string | null;

  @ApiProperty({ required: false, description: 'Numeric Brevo list id' })
  @IsOptional()
  @IsString()
  @Matches(/^\d+$/, { message: 'Brevo list id must contain only digits' })
  brevoResignedListId?: string | null;

  @ApiProperty({
    required: false,
    description: 'Numeric Brevo prospects list id. Active members are removed from it.',
  })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  @Matches(/^\d+$/, { message: 'Brevo list id must contain only digits' })
  brevoProspectsListId?: string | null;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  legalForm?: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  foundedDate?: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  certificateSignatory?: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  coopPhone?: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  coopEmail?: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  coopWebsite?: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  vatNumber?: string;

  @ApiProperty({
    required: false,
    description: 'Coop address as JSON: { street, number, postalCode, city, country }',
  })
  @IsOptional()
  coopAddress?: Record<string, string> | null;
}
