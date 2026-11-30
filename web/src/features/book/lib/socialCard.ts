export type SocialRatio = '16:9' | '4:5' | '9:16' | '1:1';
export type SocialTheme = 'papel' | 'noche-azul' | 'tinta';
export type SocialMode = 'cita' | 'libro';
export type QuoteScale = 'auto' | 's' | 'm' | 'l';
export type SocialNetwork = 'x' | 'threads' | 'whatsapp';

export interface SocialCardInput {
	mode: SocialMode;
	ratio: SocialRatio;
	theme: SocialTheme;
	scale: QuoteScale;
	quote: string;
	note: string;
	title: string;
	author: string;
	chapter: string;
	page: number;
	totalPages: number;
	pct: number;
	handle: string;
	showHandle: boolean;
	showMeta: boolean;
	showProgress: boolean;
	urlLabel: string;
}

export interface SocialHook {
	id: string;
	label: string;
	text: string;
}

export const SOCIAL_HOOKS: readonly SocialHook[] = [
	{
		id: 'subrayado',
		label: 'Subrayado de hoy',
		text: 'Subrayado de hoy en Ignit. ¿Qué pasaje te quedó dando vueltas esta semana?',
	},
	{
		id: 'debate',
		label: '¿Quién más leyó esto?',
		text: '¿Quién más leyó esto y pensó al instante lo actual que sigue siendo?',
	},
	{
		id: 'reflexion',
		label: 'Me dejó pensando',
		text: 'Me dejó pensando este fragmento. Muy recomendable si venís buscando lectura calma.',
	},
];

interface ThemeTokens {
	bg: string;
	surface: string;
	fg: string;
	muted: string;
	border: string;
	aka: string;
	akaFg: string;
	glow: string;
}

const THEME_TOKENS: Record<SocialTheme, ThemeTokens> = {
	papel: {
		bg: '#f4efe4',
		surface: '#fbf8f0',
		fg: '#23201a',
		muted: '#6f6657',
		border: '#ddd2bc',
		aka: '#2f5aa8',
		akaFg: '#f8fafc',
		glow: 'rgba(47, 90, 168, 0.10)',
	},
	'noche-azul': {
		bg: '#060913',
		surface: '#080c17',
		fg: '#e6edf7',
		muted: '#8296b8',
		border: '#232941',
		aka: '#5f86c9',
		akaFg: '#04050a',
		glow: 'rgba(95, 134, 201, 0.22)',
	},
	tinta: {
		bg: '#14110d',
		surface: '#1c1812',
		fg: '#eae3d3',
		muted: '#a29681',
		border: '#322b20',
		aka: '#5f86c9',
		akaFg: '#04050a',
		glow: 'rgba(95, 134, 201, 0.16)',
	},
};

export function getRatioDimensions(ratio: SocialRatio): {
	width: number;
	height: number;
	networkLabel: string;
} {
	switch (ratio) {
		case '16:9':
			return { width: 1600, height: 900, networkLabel: 'X / Twitter' };
		case '4:5':
			return { width: 1080, height: 1350, networkLabel: 'IG Feed / Threads' };
		case '9:16':
			return { width: 1080, height: 1920, networkLabel: 'IG Story' };
		case '1:1':
			return { width: 1080, height: 1080, networkLabel: 'Cuadrado' };
	}
}

export function inferQuoteScale(text: string): 's' | 'm' | 'l' {
	const len = text.trim().length;
	if (len <= 95) return 'l';
	if (len <= 200) return 'm';
	return 's';
}

export function getQuoteLengthStatus(text: string): {
	label: string;
	tone: 'ok' | 'warn';
} {
	const len = text.trim().length;
	if (len <= 180) return { label: `Ideal para feed · ${len} car.`, tone: 'ok' };
	if (len <= 240) return { label: `Media · ${len} car.`, tone: 'ok' };
	return { label: `Cita extensa · ${len} car.`, tone: 'warn' };
}

export function wrapTextLines(text: string, maxCharsPerLine: number, maxLines: number): string[] {
	const words = text.trim().replace(/\s+/g, ' ').split(' ').filter(Boolean);
	if (words.length === 0) return [];
	const lines: string[] = [];
	let current = '';

	for (const word of words) {
		const candidate = current ? `${current} ${word}` : word;
		if (candidate.length <= maxCharsPerLine) {
			current = candidate;
			continue;
		}
		if (current) {
			lines.push(current);
			current = word;
		} else {
			lines.push(word.slice(0, maxCharsPerLine));
			current = word.slice(maxCharsPerLine);
		}
		if (lines.length >= maxLines) {
			const last = lines[maxLines - 1];
			lines[maxLines - 1] = last.length > 3 ? `${last.slice(0, last.length - 1)}…` : `${last}…`;
			return lines.slice(0, maxLines);
		}
	}

	if (current && lines.length < maxLines) {
		lines.push(current);
	}
	return lines;
}

export function buildShareCopy(params: {
	mode: SocialMode;
	quote: string;
	title: string;
	author: string;
	hook: string;
	url: string;
	pct?: number;
}): string {
	const hook = params.hook.trim();
	const url = params.url.trim();
	if (params.mode === 'libro') {
		const pctText = typeof params.pct === 'number' ? ` (${params.pct}% leído)` : '';
		return [hook, `Leyendo «${params.title}» de ${params.author}${pctText} en Ignit.`, url]
			.filter(Boolean)
			.join('\n\n');
	}
	const cleanQuote = params.quote.trim().replace(/^["“]|["”]$/g, '');
	return [hook, `“${cleanQuote}” — ${params.author}, en ${params.title}.`, url]
		.filter(Boolean)
		.join('\n\n');
}

export function buildSocialIntentUrl(network: SocialNetwork, text: string, url: string): string {
	const cleanText = text.trim();
	const cleanUrl = url.trim();
	switch (network) {
		case 'x':
			return `https://twitter.com/intent/tweet?text=${encodeURIComponent(cleanText)}`;
		case 'threads':
			return `https://www.threads.net/intent/post?text=${encodeURIComponent(cleanText)}`;
		case 'whatsapp': {
			const full = cleanText.includes(cleanUrl) ? cleanText : `${cleanText}\n${cleanUrl}`;
			return `https://wa.me/?text=${encodeURIComponent(full)}`;
		}
	}
}

function escapeXml(value: string): string {
	return value
		.replace(/&/g, '&amp;')
		.replace(/</g, '&lt;')
		.replace(/>/g, '&gt;')
		.replace(/"/g, '&quot;')
		.replace(/'/g, '&apos;');
}

export function renderSocialCardSvg(input: SocialCardInput): string {
	const { width, height } = getRatioDimensions(input.ratio);
	const t = THEME_TOKENS[input.theme];
	const padX = input.ratio === '9:16' ? 88 : 104;
	const padY = input.ratio === '9:16' ? 140 : 88;
	const contentWidth = width - padX * 2;
	const effectiveScale = input.scale === 'auto' ? inferQuoteScale(input.quote) : input.scale;

	const quoteFontSize =
		input.ratio === '16:9'
			? effectiveScale === 'l'
				? 52
				: effectiveScale === 'm'
					? 44
					: 36
			: input.ratio === '9:16'
				? effectiveScale === 'l'
					? 56
					: effectiveScale === 'm'
						? 46
						: 38
				: effectiveScale === 'l'
					? 54
					: effectiveScale === 'm'
						? 46
						: 38;

	const charsPerLine = Math.max(20, Math.floor(contentWidth / (quoteFontSize * 0.56)));
	const maxLines = input.ratio === '16:9' ? 6 : input.ratio === '9:16' ? 10 : 8;
	const quoteLines = wrapTextLines(input.quote || 'Lectura en curso en Ignit.', charsPerLine, maxLines);
	const lineHeight = Math.round(quoteFontSize * 1.44);

	const kicker = input.mode === 'cita' ? 'CITA DE VIGILIA' : 'LECTURA EN CURSO';
	const metaText = input.showMeta
		? [input.chapter.trim(), input.page > 0 ? `pág. ${input.page}` : ''].filter(Boolean).join(' · ')
		: '';

	const footerY = height - padY;
	const headerY = padY;
	const centerStartY =
		input.mode === 'cita'
			? Math.max(
					headerY + 135,
					Math.round(height / 2 - (quoteLines.length * lineHeight) / 2 + quoteFontSize * 0.35),
				)
			: Math.round(height / 2 - 90);

	const noteLines = input.note.trim() ? wrapTextLines(input.note.trim(), Math.floor(contentWidth / 18), 2) : [];
	const handleLine =
		input.showHandle && input.handle.trim()
			? `${input.handle.trim()} · leyendo en Ignit`
			: '';

	const pctClamped = Math.min(100, Math.max(0, Math.round(input.pct)));
	const barWidth = Math.min(contentWidth, 640);
	const barFillWidth = Math.round((barWidth * pctClamped) / 100);

	const bodySvg =
		input.mode === 'cita'
			? `
  <text x="${padX}" y="${centerStartY - Math.round(quoteFontSize * 0.9)}" font-family="Georgia, 'Times New Roman', serif" font-size="${Math.round(quoteFontSize * 1.5)}" fill="${t.aka}">“</text>
  ${quoteLines
		.map(
			(line, idx) =>
				`<text x="${padX}" y="${centerStartY + idx * lineHeight}" font-family="Georgia, 'Times New Roman', serif" font-size="${quoteFontSize}" fill="${t.fg}">${escapeXml(line)}</text>`,
		)
		.join('\n  ')}
  ${
		noteLines.length > 0
			? `<rect x="${padX}" y="${centerStartY + quoteLines.length * lineHeight + 18}" width="4" height="${noteLines.length * 36}" fill="${t.aka}"/>
  ${noteLines
		.map(
			(line, idx) =>
				`<text x="${padX + 20}" y="${centerStartY + quoteLines.length * lineHeight + 44 + idx * 36}" font-family="system-ui, sans-serif" font-size="26" fill="${t.muted}">${escapeXml(line)}</text>`,
		)
		.join('\n  ')}`
			: ''
	}`
			: `
  <text x="${padX}" y="${centerStartY}" font-family="Georgia, 'Times New Roman', serif" font-size="${input.ratio === '16:9' ? 54 : 58}" fill="${t.fg}">${escapeXml(input.title)}</text>
  <text x="${padX}" y="${centerStartY + 54}" font-family="system-ui, sans-serif" font-size="30" fill="${t.muted}">${escapeXml(input.author)}</text>
  ${
		input.showProgress
			? `<text x="${padX}" y="${centerStartY + 122}" font-family="ui-monospace, monospace" font-size="24" fill="${t.muted}">Avance en Vigilia · ${pctClamped}% (${input.page}${input.totalPages > 0 ? ` / ${input.totalPages}` : ''} pág.)</text>
  <rect x="${padX}" y="${centerStartY + 144}" width="${barWidth}" height="10" rx="5" fill="${t.border}"/>
  <rect x="${padX}" y="${centerStartY + 144}" width="${Math.max(12, barFillWidth)}" height="10" rx="5" fill="${t.aka}"/>`
			: ''
	}
  ${
		noteLines.length > 0
			? noteLines
					.map(
						(line, idx) =>
							`<text x="${padX}" y="${centerStartY + 216 + idx * 36}" font-family="system-ui, sans-serif" font-size="26" fill="${t.muted}">${escapeXml(line)}</text>`,
					)
					.join('\n  ')
			: ''
	}`;

	const markScale = 0.85;
	const markX = width - padX - 54;
	const markY = footerY - 52;

	return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">
  <defs>
    <radialGradient id="ig-glow" cx="78%" cy="12%" r="60%">
      <stop offset="0%" stop-color="${t.glow}"/>
      <stop offset="100%" stop-color="${t.bg}" stop-opacity="0"/>
    </radialGradient>
  </defs>
  <rect width="${width}" height="${height}" fill="${t.bg}"/>
  <rect width="${width}" height="${height}" fill="url(#ig-glow)"/>
  <circle cx="${padX + 10}" cy="${headerY - 8}" r="7" fill="${t.aka}"/>
  <text x="${padX + 28}" y="${headerY}" font-family="ui-monospace, monospace" font-size="22" letter-spacing="3" fill="${t.muted}">${kicker}</text>
  ${metaText ? `<text x="${width - padX}" y="${headerY}" text-anchor="end" font-family="ui-monospace, monospace" font-size="22" fill="${t.muted}">${escapeXml(metaText)}</text>` : ''}
  <line x1="${padX}" y1="${headerY + 26}" x2="${width - padX}" y2="${headerY + 26}" stroke="${t.border}" stroke-width="2"/>
  ${bodySvg}
  <line x1="${padX}" y1="${footerY - 86}" x2="${width - padX}" y2="${footerY - 86}" stroke="${t.border}" stroke-width="2"/>
  <text x="${padX}" y="${footerY - 40}" font-family="Georgia, 'Times New Roman', serif" font-size="30" font-weight="600" fill="${t.fg}">${escapeXml(input.title)}</text>
  <text x="${padX}" y="${footerY - 6}" font-family="system-ui, sans-serif" font-size="24" fill="${t.muted}">${escapeXml(input.author)}</text>
  ${handleLine ? `<text x="${padX}" y="${footerY + 28}" font-family="ui-monospace, monospace" font-size="22" fill="${t.aka}">${escapeXml(handleLine)}</text>` : ''}
  <text x="${width - padX - 72}" y="${footerY - 16}" text-anchor="end" font-family="ui-monospace, monospace" font-size="22" fill="${t.muted}">${escapeXml(input.urlLabel)}</text>
  <rect x="${markX}" y="${markY}" width="54" height="54" rx="8" fill="${t.aka}"/>
  <g transform="translate(${markX + 3}, ${markY + 3}) scale(${markScale})">
    <path d="M32 6C33.4 13.4 36.6 16.6 44 18C36.6 19.4 33.4 22.6 32 30C30.6 22.6 27.4 19.4 20 18C27.4 16.6 30.6 13.4 32 6Z" fill="${t.akaFg}"/>
    <path d="M12 31C19.5 31 26.2 33.5 30 37.8V56C25.8 52.2 19.4 50 12 50V31Z" fill="${t.akaFg}" fill-opacity="0.88"/>
    <path d="M52 31C44.5 31 37.8 33.5 34 37.8V56C38.2 52.2 44.6 50 52 50V31Z" fill="${t.akaFg}" fill-opacity="0.88"/>
  </g>
</svg>`;
}

export async function exportSocialCardPng(input: SocialCardInput, filename: string): Promise<void> {
	const { width, height } = getRatioDimensions(input.ratio);
	const svg = renderSocialCardSvg(input);
	const svgBlob = new Blob([svg], { type: 'image/svg+xml;charset=utf-8' });
	const blobUrl = URL.createObjectURL(svgBlob);

	try {
		const img = await new Promise<HTMLImageElement>((resolve, reject) => {
			const image = new Image();
			image.onload = () => resolve(image);
			image.onerror = () => reject(new Error('No se pudo rasterizar la tarjeta'));
			image.src = blobUrl;
		});

		const canvas = document.createElement('canvas');
		canvas.width = width;
		canvas.height = height;
		const ctx = canvas.getContext('2d');
		if (!ctx) throw new Error('Canvas 2D no disponible');
		ctx.drawImage(img, 0, 0, width, height);

		const pngBlob = await new Promise<Blob | null>((resolve) =>
			canvas.toBlob((b) => resolve(b), 'image/png'),
		);
		if (!pngBlob) throw new Error('No se pudo generar el PNG');

		const pngUrl = URL.createObjectURL(pngBlob);
		const link = document.createElement('a');
		link.href = pngUrl;
		link.download = filename;
		document.body.appendChild(link);
		link.click();
		link.remove();
		window.setTimeout(() => URL.revokeObjectURL(pngUrl), 2500);
	} finally {
		URL.revokeObjectURL(blobUrl);
	}
}
