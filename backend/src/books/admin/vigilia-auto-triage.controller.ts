import { timingSafeEqual } from 'node:crypto';
import {
  Body,
  Controller,
  ForbiddenException,
  Headers,
  Post,
  Req,
  UnauthorizedException,
} from '@nestjs/common';
import {
  ApiCreatedResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import { AllowAnonymous } from '@thallesp/nestjs-better-auth';
import type { RouteSessionUser } from '../../auth/guards/session-reader.js';
import { AllowTriageToken, TRIAGE_ROLE } from '../../auth/guards/triage-token.js';
import { isAdminUser } from '../lib/book-access.js';
import { RunAutoTriageDto } from './dto/run-auto-triage.dto.js';
import { VigiliaAutoTriageService } from './vigilia-auto-triage.service.js';

function isValidCronSecret(provided: string | undefined, expected: string | undefined): boolean {
  const aStr = provided?.trim();
  const bStr = expected?.trim();
  if (!aStr || !bStr) return false;
  const a = Buffer.from(aStr, 'utf8');
  const b = Buffer.from(bStr, 'utf8');
  return a.length === b.length && timingSafeEqual(a, b);
}

/**
 * Native backend auto-triage cron endpoint for continuous Vigilia self-healing.
 * Accepts either a valid `x-cron-secret` header (matching `VIGILIA_AUTO_TRIAGE_CRON_SECRET`
 * or `CRON_SECRET`) or an authenticated `admin` / `triage` session.
 */
@ApiTags('Admin · Format Reports')
@Controller('admin/format-reports')
export class VigiliaAutoTriageController {
  constructor(private readonly autoTriageService: VigiliaAutoTriageService) {}

  @Post('auto-triage')
  @AllowAnonymous()
  @AllowTriageToken()
  @ApiOperation({
    summary: 'Run Vigilia native auto-triage sweep, re-normalization, bounded repair, and canary scan',
    description:
      'Authorized via `x-cron-secret` (`VIGILIA_AUTO_TRIAGE_CRON_SECRET` or `CRON_SECRET`) OR an authenticated `admin` / `triage` session.',
  })
  @ApiCreatedResponse({ description: 'Auto-triage run summary' })
  runAutoTriage(
    @Body() dto: RunAutoTriageDto,
    @Headers('x-cron-secret') cronSecret: string | undefined,
    @Req() req: { user?: RouteSessionUser | null },
  ) {
    const validCron =
      isValidCronSecret(cronSecret, process.env.VIGILIA_AUTO_TRIAGE_CRON_SECRET) ||
      isValidCronSecret(cronSecret, process.env.CRON_SECRET);

    if (!validCron) {
      if (!req.user) {
        throw new UnauthorizedException('Se requiere sesión admin o x-cron-secret válido');
      }
      if (!isAdminUser(req.user) && req.user.role !== TRIAGE_ROLE) {
        throw new ForbiddenException('Solo administradores pueden ejecutar el auto-triage');
      }
    }

    return this.autoTriageService.runAutoTriage(dto ?? {});
  }
}
