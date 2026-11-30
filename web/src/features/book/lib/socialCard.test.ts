import { describe, expect, it } from 'vitest';
import {
	SOCIAL_HOOKS,
	buildShareCopy,
	buildSocialIntentUrl,
	getQuoteLengthStatus,
	getRatioDimensions,
	inferQuoteScale,
	renderSocialCardSvg,
	wrapTextLines,
} from './socialCard';

describe('socialCard', () => {
	it('returns exact export dimensions for each social ratio', () => {
		expect(getRatioDimensions('16:9')).toEqual({
			width: 1600,
			height: 900,
			networkLabel: 'X / Twitter',
		});
		expect(getRatioDimensions('4:5')).toEqual({
			width: 1080,
			height: 1350,
			networkLabel: 'IG Feed / Threads',
		});
		expect(getRatioDimensions('9:16')).toEqual({
			width: 1080,
			height: 1920,
			networkLabel: 'IG Story',
		});
		expect(getRatioDimensions('1:1')).toEqual({
			width: 1080,
			height: 1080,
			networkLabel: 'Cuadrado',
		});
	});

	it('infers quote scale and length status from character count', () => {
		expect(inferQuoteScale('Breve pasaje.')).toBe('l');
		expect(inferQuoteScale('a'.repeat(140))).toBe('m');
		expect(inferQuoteScale('a'.repeat(240))).toBe('s');

		expect(getQuoteLengthStatus('Breve').tone).toBe('ok');
		expect(getQuoteLengthStatus('a'.repeat(250)).tone).toBe('warn');
	});

	it('wraps long text into bounded lines without dropping words', () => {
		const lines = wrapTextLines(
			'El universo (que otros llaman la Biblioteca) se compone de un número indefinido de galerías hexagonales.',
			28,
			5,
		);
		expect(lines.length).toBeGreaterThan(2);
		expect(lines.length).toBeLessThanOrEqual(5);
		expect(lines.join(' ')).toContain('hexagonales.');
	});

	it('builds post copy with hook, quote, author and URL', () => {
		const copy = buildShareCopy({
			mode: 'cita',
			quote: 'Algo, sin embargo, recogeré.',
			title: 'El Aleph',
			author: 'Jorge Luis Borges',
			hook: SOCIAL_HOOKS[0].text,
			url: 'https://ignit.ar/lecturas/1',
		});
		expect(copy).toContain(SOCIAL_HOOKS[0].text);
		expect(copy).toContain('“Algo, sin embargo, recogeré.”');
		expect(copy).toContain('Jorge Luis Borges');
		expect(copy).toContain('https://ignit.ar/lecturas/1');
	});

	it('builds valid share intent URLs for X, Threads and WhatsApp', () => {
		const xUrl = buildSocialIntentUrl('x', 'Hola mundo', 'https://ignit.ar/lecturas/1');
		const threadsUrl = buildSocialIntentUrl('threads', 'Hola mundo', 'https://ignit.ar/lecturas/1');
		const waUrl = buildSocialIntentUrl('whatsapp', 'Hola mundo', 'https://ignit.ar/lecturas/1');

		expect(xUrl).toContain('https://twitter.com/intent/tweet?');
		expect(threadsUrl).toContain('https://www.threads.net/intent/post?');
		expect(waUrl).toContain('https://wa.me/?text=');
	});

	it('renders an SVG with Chispa y Lomo mark, escaped text and theme colors', () => {
		const svg = renderSocialCardSvg({
			mode: 'cita',
			ratio: '4:5',
			theme: 'noche-azul',
			scale: 'auto',
			quote: 'A & B < C',
			note: 'Nota personal',
			title: 'Ficciones',
			author: 'Borges',
			chapter: 'Cap. III',
			page: 64,
			totalPages: 182,
			pct: 35,
			handle: '@santidele',
			showHandle: true,
			showMeta: true,
			showProgress: true,
			urlLabel: 'ignit.ar/l/1',
		});

		expect(svg).toContain('viewBox="0 0 1080 1350"');
		expect(svg).toContain('#060913');
		expect(svg).toContain('A &amp; B &lt; C');
		expect(svg).toContain('@santidele · leyendo en Ignit');
		expect(svg).toContain('33.4 13.4'); // Chispa y Lomo path
		expect(svg).not.toContain('熒');
	});
});
