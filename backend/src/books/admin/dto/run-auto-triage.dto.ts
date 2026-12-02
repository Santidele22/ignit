import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsBoolean, IsInt, IsOptional, Max, Min } from 'class-validator';

export class RunAutoTriageDto {
  @ApiPropertyOptional({ description: 'Bypass cooldown window when triggered manually' })
  @IsOptional()
  @IsBoolean()
  force?: boolean;

  @ApiPropertyOptional({ minimum: 1, maximum: 50, default: 20 })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(50)
  maxAuditBooks?: number;

  @ApiPropertyOptional({ minimum: 0, maximum: 20, default: 3 })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(20)
  maxReextracts?: number;

  @ApiPropertyOptional({ minimum: 0, maximum: 20, default: 3 })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(20)
  maxRepairs?: number;

  @ApiPropertyOptional({ minimum: 0, maximum: 30, default: 6 })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(30)
  maxLlmCalls?: number;

  @ApiPropertyOptional({ minimum: 0, maximum: 10, default: 2 })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(10)
  maxCanaryBooks?: number;
}
