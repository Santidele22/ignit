import {
  Body,
  Controller,
  Get,
  Param,
  ParseIntPipe,
  Patch,
  Post,
  Query,
  Req,
  Res,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiCreatedResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiTags,
} from '@nestjs/swagger';
import { Roles } from '@thallesp/nestjs-better-auth';
import type { Response } from 'express';
import type { RouteSessionUser } from '../../auth/guards/session-reader.js';
import { ApiAdminAuth } from '../../common/swagger/api-decorators.js';
import { requireSessionUser } from '../lib/book-access.js';
import { BooksAdminService } from './books-admin.service.js';
import { AdminFormatReportsQueryDto } from './dto/admin-format-reports-query.dto.js';
import { AuditFormatReportsDto } from './dto/audit-format-reports.dto.js';
import { UpdateFormatReportDto } from './dto/update-format-report.dto.js';

/**
 * Admin-only triage surface for Vigilia reader format/layout error reports.
 */
@ApiTags('Admin · Format Reports')
@Controller('admin/format-reports')
@Roles(['admin'])
@ApiAdminAuth()
export class FormatReportsAdminController {
  constructor(private readonly booksAdminService: BooksAdminService) {}

  @Get()
  @ApiOperation({
    summary: 'List batched reader format reports (admin only)',
    description:
      'Paginated envelope `{ items, total, offset, limit }` of deduplicated reader error reports with book metadata. Defaults to `status=open`.',
  })
  @ApiOkResponse({ description: 'Paginated format reports' })
  @ApiBadRequestResponse({ description: 'Invalid filter or pagination parameters' })
  list(@Query() query: AdminFormatReportsQueryDto) {
    return this.booksAdminService.listFormatReports(query);
  }

  @Post('audit')
  @ApiOperation({
    summary: 'Run deterministic reading quality audit and batch issues into Errores (admin only)',
  })
  @ApiCreatedResponse({ description: 'Audit summary counts' })
  audit(@Body() dto: AuditFormatReportsDto) {
    return this.booksAdminService.auditFormatReports(dto ?? {});
  }

  @Post('books/:bookId/reextract')
  @ApiOperation({
    summary: 'Re-extract a book with current deterministic rules and auto-resolve fixed reports (admin only)',
  })
  @ApiParam({ name: 'bookId', type: Number })
  @ApiCreatedResponse({ description: 'Re-extraction and resolution summary' })
  @ApiNotFoundResponse({ description: 'Book or source file not found' })
  reextractBook(
    @Param('bookId', ParseIntPipe) bookId: number,
    @Req() req: { user?: RouteSessionUser | null },
  ) {
    const user = requireSessionUser(req.user);
    return this.booksAdminService.reextractAndResolveBook(bookId, user.id);
  }

  @Patch(':id')
  @ApiOperation({
    summary: 'Update triage status or resolution note of a format report (admin only)',
  })
  @ApiParam({ name: 'id', type: Number })
  @ApiOkResponse({ description: 'Updated format report' })
  @ApiBadRequestResponse({ description: 'Invalid status payload' })
  @ApiNotFoundResponse({ description: 'Format report not found' })
  update(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: UpdateFormatReportDto,
    @Req() req: { user?: RouteSessionUser | null },
  ) {
    const user = requireSessionUser(req.user);
    return this.booksAdminService.updateFormatReport(id, dto, user.id);
  }

  @Get(':id/screenshot')
  @ApiOperation({
    summary: 'Fetch the screenshot attached to a format report (admin only)',
  })
  @ApiParam({ name: 'id', type: Number })
  @ApiOkResponse({ description: 'Screenshot image bytes' })
  @ApiNotFoundResponse({ description: 'Format report or screenshot not found' })
  async screenshot(
    @Param('id', ParseIntPipe) id: number,
    @Res() res: Response,
  ): Promise<void> {
    const { buffer, mimeType } = await this.booksAdminService.getFormatReportScreenshot(id);
    res.setHeader('Content-Type', mimeType);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'private, max-age=300');
    res.send(buffer);
  }
}
