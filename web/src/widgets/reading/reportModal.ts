import { reportBookFormat } from '../../features/book/api/books';
import {
	body,
	progPage,
	readerArticle,
	reportCancelBtn,
	reportDescriptionInput,
	reportErrorForm,
	reportErrorModal,
	reportModalCloseBtn,
	reportModalContext,
	reportModalStatus,
	reportReasonSelect,
	reportScreenshotClearBtn,
	reportScreenshotInput,
	reportScreenshotPreview,
	reportSubmitBtn,
	topbarReportBtn,
} from './dom';
import { announce } from './feedback';
import { getPrefs } from './prefs';

type ReportContext = {
	chunkId: string;
	page: number;
	excerpt?: string;
};

const MAX_IMAGE_WIDTH = 1400;
const MAX_DATA_URL_BYTES = 500 * 1024;

let activeContext: ReportContext | null = null;
let screenshotDataUrl: string | undefined;
let wired = false;

export function findVisibleChunkContext(): ReportContext | null {
	const chunks = readerArticle?.querySelectorAll<HTMLElement>('[data-chunk-id]');
	if (!chunks || chunks.length === 0) return null;
	let chosen: HTMLElement = chunks[0];
	for (const el of chunks) {
		const rect = el.getBoundingClientRect();
		if (rect.bottom > 80) {
			chosen = el;
			break;
		}
	}
	const chunkId = chosen.dataset.chunkId;
	if (!chunkId) return null;
	const pageNum = Number(chosen.dataset.page || progPage?.textContent || 1);
	const page = Number.isFinite(pageNum) && pageNum >= 1 ? Math.trunc(pageNum) : 1;
	const excerpt = (chosen.textContent || '').trim().slice(0, 380);
	return { chunkId, page, ...(excerpt ? { excerpt } : {}) };
}

function clearScreenshot() {
	screenshotDataUrl = undefined;
	if (reportScreenshotInput) reportScreenshotInput.value = '';
	if (reportScreenshotPreview) {
		reportScreenshotPreview.src = '';
		reportScreenshotPreview.hidden = true;
	}
	if (reportScreenshotClearBtn) reportScreenshotClearBtn.hidden = true;
}

async function compressImageBlob(blob: Blob): Promise<string> {
	const bitmapUrl = URL.createObjectURL(blob);
	try {
		const img = await new Promise<HTMLImageElement>((resolve, reject) => {
			const el = new Image();
			el.onload = () => resolve(el);
			el.onerror = () => reject(new Error('No se pudo leer la imagen'));
			el.src = bitmapUrl;
		});
		const scale = img.width > MAX_IMAGE_WIDTH ? MAX_IMAGE_WIDTH / img.width : 1;
		const width = Math.max(1, Math.round(img.width * scale));
		const height = Math.max(1, Math.round(img.height * scale));
		const canvas = document.createElement('canvas');
		canvas.width = width;
		canvas.height = height;
		const ctx = canvas.getContext('2d');
		if (!ctx) throw new Error('Canvas no disponible');
		ctx.drawImage(img, 0, 0, width, height);

		for (const mime of ['image/webp', 'image/jpeg'] as const) {
			for (const quality of [0.82, 0.68, 0.52]) {
				const url = canvas.toDataURL(mime, quality);
				if (url.startsWith(`data:${mime};base64,`) && url.length * 0.75 <= MAX_DATA_URL_BYTES) {
					return url;
				}
			}
		}
		throw new Error('La captura es demasiado pesada incluso comprimida');
	} finally {
		URL.revokeObjectURL(bitmapUrl);
	}
}

async function attachScreenshotFile(file: Blob) {
	if (reportModalStatus) reportModalStatus.textContent = 'Procesando captura…';
	try {
		const dataUrl = await compressImageBlob(file);
		screenshotDataUrl = dataUrl;
		if (reportScreenshotPreview) {
			reportScreenshotPreview.src = dataUrl;
			reportScreenshotPreview.hidden = false;
		}
		if (reportScreenshotClearBtn) reportScreenshotClearBtn.hidden = false;
		if (reportModalStatus) reportModalStatus.textContent = '';
	} catch (err) {
		clearScreenshot();
		if (reportModalStatus) {
			reportModalStatus.textContent =
				err instanceof Error ? err.message : 'No se pudo procesar la imagen';
		}
	}
}

export function closeReportModal() {
	if (!reportErrorModal) return;
	reportErrorModal.hidden = true;
	activeContext = null;
	if (reportModalStatus) reportModalStatus.textContent = '';
	if (reportDescriptionInput) reportDescriptionInput.value = '';
	clearScreenshot();
}

export function openReportModal(context: ReportContext) {
	if (!reportErrorModal) return;
	activeContext = context;
	if (reportModalContext) {
		reportModalContext.textContent = `Página ${context.page} · bloque ${context.chunkId}`;
	}
	if (reportModalStatus) reportModalStatus.textContent = '';
	reportErrorModal.hidden = false;
	reportDescriptionInput?.focus();
}

export function wireReportModal() {
	if (wired) return;
	wired = true;

	topbarReportBtn?.addEventListener('click', () => {
		const ctx = findVisibleChunkContext();
		if (!ctx) {
			announce('todavía no hay contenido cargado para reportar');
			return;
		}
		openReportModal(ctx);
	});

	reportModalCloseBtn?.addEventListener('click', closeReportModal);
	reportCancelBtn?.addEventListener('click', closeReportModal);

	reportErrorModal?.addEventListener('click', (event) => {
		if (event.target === reportErrorModal) {
			closeReportModal();
		}
	});

	document.addEventListener('keydown', (event) => {
		if (event.key === 'Escape' && reportErrorModal && !reportErrorModal.hidden) {
			closeReportModal();
		}
	});

	reportScreenshotClearBtn?.addEventListener('click', clearScreenshot);

	reportScreenshotInput?.addEventListener('change', () => {
		const file = reportScreenshotInput?.files?.[0];
		if (file) void attachScreenshotFile(file);
	});

	document.addEventListener('paste', (event) => {
		if (!reportErrorModal || reportErrorModal.hidden) return;
		const items = event.clipboardData?.items;
		if (!items) return;
		for (const item of items) {
			if (item.type.startsWith('image/')) {
				const blob = item.getAsFile();
				if (blob) {
					event.preventDefault();
					void attachScreenshotFile(blob);
					break;
				}
			}
		}
	});

	reportErrorForm?.addEventListener('submit', async (event) => {
		event.preventDefault();
		if (!activeContext) return;
		const bookId = Number(body.dataset.bookId || 0);
		if (!Number.isInteger(bookId) || bookId <= 0) return;

		const reason = reportReasonSelect?.value || 'broken_layout';
		const description = reportDescriptionInput?.value.trim() || undefined;
		const prefs = getPrefs();

		if (reportSubmitBtn) reportSubmitBtn.disabled = true;
		if (reportModalStatus) reportModalStatus.textContent = 'Enviando reporte…';

		try {
			await reportBookFormat(bookId, {
				chunkId: activeContext.chunkId,
				page: activeContext.page,
				reason,
				...(activeContext.excerpt ? { excerpt: activeContext.excerpt } : {}),
				...(description ? { description } : {}),
				...(screenshotDataUrl ? { screenshotDataUrl } : {}),
				metadata: {
					platform: 'web',
					viewport: `${window.innerWidth}x${window.innerHeight}`,
					align: prefs.align,
					theme: body.dataset.theme || 'vigilia',
					...(getComputedStyle(document.documentElement).getPropertyValue('--w-size').trim()
						? {
								fontSize: getComputedStyle(document.documentElement)
									.getPropertyValue('--w-size')
									.trim(),
							}
						: {}),
				},
			});
			closeReportModal();
			announce('error reportado · gracias por ayudar a mejorar el visor');
		} catch {
			if (reportModalStatus) {
				reportModalStatus.textContent = 'No se pudo enviar el reporte. Intentá de nuevo.';
			}
		} finally {
			if (reportSubmitBtn) reportSubmitBtn.disabled = false;
		}
	});
}
