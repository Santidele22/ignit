import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  MaxLength,
  Min,
} from 'class-validator';
import {
  DEFAULT_FORMAT_REPORT_REASON,
  FORMAT_REPORT_EXCERPT_MAX_LENGTH,
} from '../entities/format-report.entity.js';

/** Body of `POST /books/:id/format-reports`. */
export class CreateFormatReportDto {
  @ApiProperty({ type: String, maxLength: 64, example: 'c-12-3' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(64)
  chunkId: string;

  @ApiProperty({ type: Number, minimum: 1, example: 12 })
  @IsInt()
  @Min(1)
  page: number;

  @ApiPropertyOptional({
    type: String,
    maxLength: 64,
    default: DEFAULT_FORMAT_REPORT_REASON,
    example: DEFAULT_FORMAT_REPORT_REASON,
    description:
      "Report category (e.g. 'broken_layout', 'ocr_noise', 'split_code', 'bad_heading', 'other')",
  })
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(64)
  reason?: string;

  @ApiPropertyOptional({ type: String, maxLength: FORMAT_REPORT_EXCERPT_MAX_LENGTH })
  @IsOptional()
  @IsString()
  @MaxLength(FORMAT_REPORT_EXCERPT_MAX_LENGTH)
  excerpt?: string;
}
