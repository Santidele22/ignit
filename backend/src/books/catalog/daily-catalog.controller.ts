import { timingSafeEqual } from 'node:crypto';
import {
  Body,
  Controller,
  ForbiddenException,
  Get,
  Headers,
  Post,
  Query,
  Req,
  UnauthorizedException,
} from '@nestjs/common';
import { Roles } from '@thallesp/nestjs-better-auth';
import {
  ApiCreatedResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import { AllowAnonymous } from '@thallesp/nestjs-better-auth';
import { Type } from 'class-transformer';
import { IsArray, IsInt, IsOptional, IsString, Max, Min } from 'class-validator';
import type { RouteSessionUser } from '../../auth/guards/session-reader.js';
import { isAdminUser } from '../lib/book-access.js';
import { DailyCatalogService } from './daily-catalog.service.js';

export class DailyIngestDto {
  @Type(() => Number)
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(20)
  count?: number;

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  languages?: string[];
}

class DailyHistoryQueryDto {
  @Type(() => Number)
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(90)
  days?: number;
}

function isValidCronSecret(provided: string | undefined, expected: string | undefined): boolean {
  if (!provided || !expected) return false;
  const a = Buffer.from(provided.trim(), 'utf8');
  const b = Buffer.from(expected.trim(), 'utf8');
  return a.length === b.length && timingSafeEqual(a, b);
}

/**
 * Automated daily catalog ingestion endpoint.
 * Accepts either an authenticated `admin` session or a valid `x-cron-secret`
 * header matching `process.env.CRON_SECRET`.
 */
@ApiTags('Admin · Catalog')
@Controller('admin/catalog')
export class DailyCatalogController {
  constructor(private readonly dailyCatalogService: DailyCatalogService) {}

  @Get('daily-ingest/history')
  @Roles(['admin'])
  @ApiOperation({
    summary: 'Recent daily ingestions per day (admin only)',
    description:
      'Lists the books the automated daily ingest created in the last `days` days (default 7, max 90), grouped by local day, including books later unpublished (retirados) so the admin can audit the catalog feed.',
  })
  @ApiOkResponse({ description: '`{ days, total }` grouped ingest history' })
  history(@Query() query: DailyHistoryQueryDto) {
    return this.dailyCatalogService.ingestHistory(query?.days ?? 7);
  }

  @Post('daily-ingest')
  @AllowAnonymous()
  @ApiOperation({
    summary: 'Recommend and publish up to 5 open-access books to the public catalog',
    description:
      'Authorized via admin session OR `x-cron-secret` matching `CRON_SECRET`. Fetches Public Domain EPUBs, validates with EPUB firewall + deterministic audit, and publishes as IGB1.',
  })
  @ApiCreatedResponse({ description: 'Daily ingestion summary' })
  dailyIngest(
    @Body() dto: DailyIngestDto,
    @Headers('x-cron-secret') cronSecret: string | undefined,
    @Req() req: { user?: RouteSessionUser | null },
  ) {
    const validCron = isValidCronSecret(cronSecret, process.env.CRON_SECRET);
    if (!validCron) {
      if (!req.user) {
        throw new UnauthorizedException('Se requiere sesión admin o x-cron-secret válido');
      }
      if (!isAdminUser(req.user)) {
        throw new ForbiddenException('Solo administradores pueden ejecutar la ingesta diaria');
      }
    }

    return this.dailyCatalogService.ingestDailyBooks({
      count: dto?.count ?? 5,
      languages: dto?.languages,
    });
  }
}
