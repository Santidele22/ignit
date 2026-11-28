import { Controller, Get, HttpCode, HttpStatus, Optional, Res } from '@nestjs/common';
import { ApiOkResponse, ApiOperation, ApiServiceUnavailableResponse, ApiTags } from '@nestjs/swagger';
import { InjectDataSource } from '@nestjs/typeorm';
import { AllowAnonymous } from '@thallesp/nestjs-better-auth';
import type { Response } from 'express';
import type { DataSource } from 'typeorm';
import { AppService } from './app.service.js';

const HEALTH_DB_TIMEOUT_MS = 5_000;

@ApiTags('Health')
@Controller()
export class AppController {
  constructor(
    private readonly appService: AppService,
    @Optional()
    @InjectDataSource()
    private readonly dataSource?: DataSource,
  ) {}

  @Get()
  @AllowAnonymous()
  @ApiOperation({ summary: 'Root ping', description: 'Returns a plain greeting string.' })
  @ApiOkResponse({ description: 'Service is up', schema: { type: 'string', example: 'Hello World!' } })
  getHello(): string {
    return this.appService.getHello();
  }

  @Get('health')
  @AllowAnonymous()
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'DB-warm health check',
    description: 'Executes a lightweight SELECT 1 against the database so keep-alive pings keep both Render and Neon warm.',
  })
  @ApiOkResponse({ description: 'API and DB are healthy' })
  @ApiServiceUnavailableResponse({ description: 'Database probe failed' })
  async getHealth(@Res({ passthrough: true }) res?: Response): Promise<{ status: 'ok' | 'degraded'; db: 'ok' | 'error' }> {
    if (!this.dataSource) {
      return { status: 'ok', db: 'ok' };
    }

    try {
      let timer: ReturnType<typeof setTimeout> | undefined;
      await Promise.race([
        this.dataSource.query('SELECT 1'),
        new Promise((_, reject) => {
          timer = setTimeout(() => reject(new Error('Health DB probe timed out')), HEALTH_DB_TIMEOUT_MS);
        }),
      ]).finally(() => {
        if (timer) clearTimeout(timer);
      });
      return { status: 'ok', db: 'ok' };
    } catch {
      res?.status(HttpStatus.SERVICE_UNAVAILABLE);
      return { status: 'degraded', db: 'error' };
    }
  }
}
