import { describe, expect, it } from 'vitest';
import { ingestDayLabel, ingestTimeLabel } from './admin-ingest';

describe('ingestDayLabel', () => {
	it('renders the current day as Hoy regardless of timezone egress', () => {
		const now = new Date('2026-12-01T21:30:00.000Z'); // 18:30 ART
		expect(ingestDayLabel('2026-12-01', now)).toBe('Hoy');
	});

	it('renders past days as a short es-AR date with weekday', () => {
		const now = new Date('2026-12-01T21:30:00.000Z');
		expect(ingestDayLabel('2026-11-30', now)).toMatch(/lunes/i);
		expect(ingestDayLabel('2026-11-30', now)).toContain('30');
	});
});

describe('ingestTimeLabel', () => {
	it('formats an ISO timestamp as HH:mm', () => {
		expect(ingestTimeLabel('2026-12-01T14:00:05.000Z')).toMatch(/\d{1,2}:\d{2}/);
	});
});
