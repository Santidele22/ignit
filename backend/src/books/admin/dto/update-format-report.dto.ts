import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsIn, IsOptional, IsString, MaxLength } from 'class-validator';
import {
  FORMAT_REPORT_RESOLUTION_NOTE_MAX_LENGTH,
  FORMAT_REPORT_STATUSES,
  type FormatReportStatus,
} from '../../entities/format-report.entity.js';

/** Body of `PATCH /admin/format-reports/:id`. */
export class UpdateFormatReportDto {
  @ApiProperty({ enum: FORMAT_REPORT_STATUSES })
  @IsIn(FORMAT_REPORT_STATUSES)
  status: FormatReportStatus;

  @ApiPropertyOptional({ type: String, maxLength: FORMAT_REPORT_RESOLUTION_NOTE_MAX_LENGTH })
  @IsOptional()
  @IsString()
  @MaxLength(FORMAT_REPORT_RESOLUTION_NOTE_MAX_LENGTH)
  resolutionNote?: string;
}
