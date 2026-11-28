import { ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsIn, IsInt, IsOptional, IsString, MaxLength, Min } from 'class-validator';
import { MAX_LIMIT, PaginationQueryDto } from '../../../common/pagination/pagination.dto.js';
import { FORMAT_REPORT_STATUSES } from '../../entities/format-report.entity.js';

export const ADMIN_FORMAT_REPORT_STATUS_FILTERS = [
  ...FORMAT_REPORT_STATUSES,
  'all',
] as const;

export type AdminFormatReportStatusFilter =
  (typeof ADMIN_FORMAT_REPORT_STATUS_FILTERS)[number];

/** Query of `GET /admin/format-reports` supporting 1-based `page`/`pageSize` pagination. */
export class AdminFormatReportsQueryDto extends PaginationQueryDto {
  @ApiPropertyOptional({
    enum: ADMIN_FORMAT_REPORT_STATUS_FILTERS,
    default: 'open',
    description: 'Filter by triage status (defaults to open; pass all for every status)',
  })
  @IsOptional()
  @IsIn(ADMIN_FORMAT_REPORT_STATUS_FILTERS)
  status?: AdminFormatReportStatusFilter;

  @ApiPropertyOptional({ type: String, maxLength: 64 })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  reason?: string;

  @ApiPropertyOptional({ type: Number, minimum: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  bookId?: number;

  @ApiPropertyOptional({ type: Number, minimum: 1, default: 1, description: '1-based page number' })
  @Type(() => Number)
  @IsOptional()
  @IsInt()
  @Min(1)
  page?: number;

  @ApiPropertyOptional({
    type: Number,
    minimum: 1,
    maximum: MAX_LIMIT,
    default: 20,
    description: `Page size (clamped to 1..${MAX_LIMIT})`,
  })
  @Type(() => Number)
  @IsOptional()
  @IsInt()
  @Min(1)
  pageSize?: number;

  override isPaginated(): boolean {
    return true;
  }

  override limitValue(): number {
    if (this.pageSize === undefined) {
      return super.limitValue();
    }
    return Math.min(Math.max(Math.trunc(this.pageSize), 1), MAX_LIMIT);
  }

  override offsetValue(): number {
    if (this.page === undefined) {
      return super.offsetValue();
    }
    return Math.max(0, Math.trunc(this.page) - 1) * this.limitValue();
  }
}
