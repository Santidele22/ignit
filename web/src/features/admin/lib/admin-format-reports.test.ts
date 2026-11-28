import { describe, expect, it } from 'vitest';
import {
	FORMAT_REPORT_REASON_LABELS,
	FORMAT_REPORT_STATUS_LABELS,
	adminFormatReportScreenshotUrl,
} from './admin-api';

describe('admin format reports helpers', () => {
	it('provides Spanish labels for all expected report reasons and statuses', () => {
		expect(FORMAT_REPORT_REASON_LABELS.broken_layout).toBeTruthy();
		expect(FORMAT_REPORT_REASON_LABELS.split_code).toBeTruthy();
		expect(FORMAT_REPORT_REASON_LABELS.missing_content).toBeTruthy();
		expect(FORMAT_REPORT_STATUS_LABELS.open).toBe('Abierto');
		expect(FORMAT_REPORT_STATUS_LABELS.in_progress).toBe('En progreso');
		expect(FORMAT_REPORT_STATUS_LABELS.fixed).toBe('Resuelto');
		expect(FORMAT_REPORT_STATUS_LABELS.wontfix).toBe('Descartado');
	});

	it('builds the admin screenshot URL without double slashes', () => {
		expect(adminFormatReportScreenshotUrl(42)).toMatch(/\/admin\/format-reports\/42\/screenshot$/);
	});
});
