import {
	SOCIAL_HOOKS,
	buildShareCopy,
	buildSocialIntentUrl,
	exportSocialCardPng,
	getQuoteLengthStatus,
	getRatioDimensions,
	inferQuoteScale,
	type QuoteScale,
	type SocialCardInput,
	type SocialMode,
	type SocialNetwork,
	type SocialRatio,
	type SocialTheme,
} from '../../features/book/lib/socialCard';
import { closeChapterDeck, closeTimerDeck, closeViewDeck } from './decks';
import { getActiveEditSpan, getSelRange, hideSelbar } from './selection';
import { state } from './state';

interface ShareState {
	mode: SocialMode;
	ratio: SocialRatio;
	theme: SocialTheme;
	scale: QuoteScale;
	quote: string;
	note: string;
	handle: string;
	showHandle: boolean;
	showMeta: boolean;
	showProgress: boolean;
	hookId: string;
	captionDirty: boolean;
}

export function initSocialShare(): void {
	const deck = document.getElementById('shareDeck');
	const studio = document.getElementById('shareStudioModal');
	if (!deck || !studio) return;

	const bookTitle = document.body.dataset.bookTitle || 'Lectura en Ignit';
	const bookAuthor = document.body.dataset.bookAuthor || 'Ignit';
	const shareUrl = `${window.location.origin}${window.location.pathname}`;
	const urlLabel = `${window.location.host}${window.location.pathname}`;

	const shareState: ShareState = {
		mode: 'cita',
		ratio: '9:16',
		theme: document.documentElement.dataset.palette === 'noche-azul' ? 'noche-azul' : 'papel',
		scale: 'auto',
		quote: 'Seleccioná cualquier pasaje del libro para convertirlo en una tarjeta editorial.',
		note: '',
		handle: '',
		showHandle: false,
		showMeta: true,
		showProgress: true,
		hookId: SOCIAL_HOOKS[0].id,
		captionDirty: false,
	};

	const drawerNoteInput = document.getElementById('drawerNoteInput') as HTMLInputElement | null;
	const studioQuoteInput = document.getElementById('studioQuoteInput') as HTMLTextAreaElement | null;
	const studioCaptionInput = document.getElementById('studioCaptionInput') as HTMLTextAreaElement | null;
	const studioChkHandle = document.getElementById('studioChkHandle') as HTMLInputElement | null;
	const studioHandleInput = document.getElementById('studioHandleInput') as HTMLInputElement | null;
	const studioChkMeta = document.getElementById('studioChkMeta') as HTMLInputElement | null;
	const studioChkProgress = document.getElementById('studioChkProgress') as HTMLInputElement | null;
	const drawerStatus = document.getElementById('drawerShareStatus');
	const studioStatus = document.getElementById('studioShareStatus');

	function getCurrentCardInput(): SocialCardInput {
		const page = Math.max(1, state.currentPage || 1);
		const totalPages = Math.max(page, state.totalPages || page);
		const pct = totalPages > 0 ? Math.min(100, Math.round((page / totalPages) * 100)) : 0;
		const chapterTitle = state.chapters?.[0]?.title ?? '';
		return {
			mode: shareState.mode,
			ratio: shareState.ratio,
			theme: shareState.theme,
			scale: shareState.scale,
			quote: shareState.quote,
			note: shareState.note,
			title: bookTitle,
			author: bookAuthor,
			chapter: chapterTitle,
			page,
			totalPages,
			pct,
			handle: shareState.handle,
			showHandle: shareState.showHandle,
			showMeta: shareState.showMeta,
			showProgress: shareState.showProgress,
			urlLabel,
		};
	}

	function setStatus(msg: string): void {
		if (drawerStatus) drawerStatus.textContent = msg;
		if (studioStatus) studioStatus.textContent = msg;
	}

	function syncCardPreview(prefix: 'drawer' | 'studio', input: SocialCardInput): void {
		const card = document.getElementById(`${prefix}CardPreview`);
		if (!card) return;

		const effectiveScale = input.scale === 'auto' ? inferQuoteScale(input.quote) : input.scale;
		card.dataset.ratio = input.ratio;
		card.dataset.theme = input.theme;
		card.dataset.scale = effectiveScale;

		const kicker = document.getElementById(`${prefix}CardKicker`);
		const meta = document.getElementById(`${prefix}CardMeta`);
		const citaView = document.getElementById(`${prefix}CardCita`);
		const libroView = document.getElementById(`${prefix}CardLibro`);
		const quoteEl = document.getElementById(`${prefix}CardQuote`);
		const noteEl = document.getElementById(`${prefix}CardNote`);
		const noteBookEl = document.getElementById(`${prefix}CardNoteBook`);
		const progressWrap = document.getElementById(`${prefix}CardProgressWrap`);
		const wire = document.getElementById(`${prefix}CardWire`);
		const pctEl = document.getElementById(`${prefix}CardPct`);
		const handleEl = document.getElementById(`${prefix}CardHandle`);

		if (kicker) kicker.textContent = input.mode === 'cita' ? 'Cita de Vigilia' : 'Lectura en curso';
		if (meta) {
			meta.hidden = !input.showMeta;
			meta.textContent = input.chapter ? `${input.chapter} · pág. ${input.page}` : `pág. ${input.page}`;
		}
		if (citaView) citaView.hidden = input.mode !== 'cita';
		if (libroView) libroView.hidden = input.mode !== 'libro';
		if (quoteEl) quoteEl.textContent = input.quote;

		const hasNote = input.note.trim().length > 0;
		if (noteEl) {
			noteEl.hidden = !hasNote;
			noteEl.textContent = input.note.trim();
		}
		if (noteBookEl) {
			noteBookEl.hidden = !hasNote;
			noteBookEl.textContent = input.note.trim();
		}
		if (progressWrap) progressWrap.hidden = !input.showProgress;
		if (wire) wire.style.width = `${input.pct}%`;
		if (pctEl) pctEl.textContent = `${input.pct}% · pág. ${input.page} / ${input.totalPages}`;

		if (handleEl) {
			const cleanHandle = input.handle.trim();
			handleEl.hidden = !(input.showHandle && cleanHandle);
			handleEl.textContent = cleanHandle ? `${cleanHandle} · leyendo en Ignit` : '';
		}
	}

	function refreshAll(): void {
		const input = getCurrentCardInput();
		syncCardPreview('drawer', input);
		syncCardPreview('studio', input);

		const dims = getRatioDimensions(shareState.ratio);
		const dimLabel = document.getElementById('studioDimLabel');
		if (dimLabel) dimLabel.textContent = `${dims.width} × ${dims.height} px · PNG (${dims.networkLabel})`;

		const dlBtn = document.getElementById('drawerDownloadBtn');
		if (dlBtn) dlBtn.textContent = `Descargar PNG · ${dims.networkLabel}`;

		const lenStatus = getQuoteLengthStatus(shareState.quote);
		const lenBadge = document.getElementById('studioLengthBadge');
		if (lenBadge) {
			lenBadge.textContent = lenStatus.label;
			lenBadge.classList.toggle('warn', lenStatus.tone === 'warn');
		}

		document.querySelectorAll<HTMLButtonElement>('[data-share-mode], [data-studio-mode]').forEach((btn) => {
			const val = btn.dataset.shareMode || btn.dataset.studioMode;
			btn.setAttribute('aria-pressed', String(val === shareState.mode));
		});
		document.querySelectorAll<HTMLButtonElement>('[data-share-ratio], [data-studio-ratio]').forEach((btn) => {
			const val = btn.dataset.shareRatio || btn.dataset.studioRatio;
			btn.setAttribute('aria-pressed', String(val === shareState.ratio));
		});
		document.querySelectorAll<HTMLButtonElement>('[data-share-theme], [data-studio-theme]').forEach((btn) => {
			const val = btn.dataset.shareTheme || btn.dataset.studioTheme;
			btn.setAttribute('aria-pressed', String(val === shareState.theme));
		});
		document.querySelectorAll<HTMLButtonElement>('[data-studio-scale]').forEach((btn) => {
			btn.setAttribute('aria-pressed', String(btn.dataset.studioScale === shareState.scale));
		});

		if (studioQuoteInput && studioQuoteInput.value !== shareState.quote) {
			studioQuoteInput.value = shareState.quote;
		}
		if (studioCaptionInput && !shareState.captionDirty) {
			const hook = SOCIAL_HOOKS.find((h) => h.id === shareState.hookId)?.text ?? SOCIAL_HOOKS[0].text;
			studioCaptionInput.value = buildShareCopy({
				mode: shareState.mode,
				quote: shareState.quote,
				title: bookTitle,
				author: bookAuthor,
				hook,
				url: shareUrl,
				pct: input.pct,
			});
		}
		const charCount = document.getElementById('studioCharCount');
		if (charCount && studioCaptionInput) {
			charCount.textContent = `${studioCaptionInput.value.length} / 280 caracteres (X)`;
		}
	}

	function openDrawer(mode: SocialMode, quoteText?: string): void {
		closeViewDeck();
		closeChapterDeck();
		closeTimerDeck();
		shareState.mode = mode;
		if (quoteText && quoteText.trim()) {
			shareState.quote = quoteText.trim().replace(/\s+/g, ' ');
			shareState.captionDirty = false;
		}
		deck.hidden = false;
		deck.classList.add('open');
		setStatus('');
		refreshAll();
	}

	function closeDrawer(): void {
		deck.classList.remove('open');
		window.setTimeout(() => {
			if (!deck.classList.contains('open')) deck.hidden = true;
		}, 200);
	}

	function openStudio(): void {
		closeDrawer();
		studio.hidden = false;
		setStatus('');
		refreshAll();
	}

	function closeStudio(): void {
		studio.hidden = true;
	}

	// Entry point 1: Selection pill "✦ Citar"
	document.getElementById('shareQuoteBtn')?.addEventListener('click', () => {
		const sel = getSelRange()?.toString() || getActiveEditSpan()?.textContent || '';
		hideSelbar();
		window.getSelection()?.removeAllRanges();
		openDrawer('cita', sel || undefined);
	});

	// Entry point 2: Topbar "✦ Compartir"
	document.getElementById('shareBookBtn')?.addEventListener('click', () => {
		if (deck.classList.contains('open')) {
			closeDrawer();
			return;
		}
		openDrawer('libro');
	});

	document.getElementById('shareDeckClose')?.addEventListener('click', closeDrawer);
	document.getElementById('openShareStudioBtn')?.addEventListener('click', openStudio);
	document.getElementById('shareStudioCloseBtn')?.addEventListener('click', closeStudio);

	studio.addEventListener('click', (e) => {
		if (e.target === studio) closeStudio();
	});

	document.addEventListener('keydown', (e) => {
		if (e.key !== 'Escape') return;
		if (!studio.hidden) closeStudio();
		else if (deck.classList.contains('open')) closeDrawer();
	});

	document.querySelectorAll<HTMLButtonElement>('[data-share-mode], [data-studio-mode]').forEach((btn) => {
		btn.addEventListener('click', () => {
			const m = (btn.dataset.shareMode || btn.dataset.studioMode) as SocialMode;
			shareState.mode = m;
			shareState.captionDirty = false;
			refreshAll();
		});
	});

	document.querySelectorAll<HTMLButtonElement>('[data-share-ratio], [data-studio-ratio]').forEach((btn) => {
		btn.addEventListener('click', () => {
			shareState.ratio = (btn.dataset.shareRatio || btn.dataset.studioRatio) as SocialRatio;
			refreshAll();
		});
	});

	document.querySelectorAll<HTMLButtonElement>('[data-share-theme], [data-studio-theme]').forEach((btn) => {
		btn.addEventListener('click', () => {
			shareState.theme = (btn.dataset.shareTheme || btn.dataset.studioTheme) as SocialTheme;
			refreshAll();
		});
	});

	document.querySelectorAll<HTMLButtonElement>('[data-studio-scale]').forEach((btn) => {
		btn.addEventListener('click', () => {
			shareState.scale = (btn.dataset.studioScale as QuoteScale) || 'auto';
			refreshAll();
		});
	});

	document.querySelectorAll<HTMLButtonElement>('[data-studio-hook]').forEach((btn) => {
		btn.addEventListener('click', () => {
			shareState.hookId = btn.dataset.studioHook || SOCIAL_HOOKS[0].id;
			shareState.captionDirty = false;
			document.querySelectorAll<HTMLButtonElement>('[data-studio-hook]').forEach((chip) => {
				chip.setAttribute('aria-pressed', String(chip === btn));
			});
			refreshAll();
		});
	});

	drawerNoteInput?.addEventListener('input', () => {
		shareState.note = drawerNoteInput.value;
		refreshAll();
	});

	studioQuoteInput?.addEventListener('input', () => {
		shareState.quote = studioQuoteInput.value;
		shareState.captionDirty = false;
		refreshAll();
	});

	studioCaptionInput?.addEventListener('input', () => {
		shareState.captionDirty = true;
		const charCount = document.getElementById('studioCharCount');
		if (charCount) charCount.textContent = `${studioCaptionInput.value.length} / 280 caracteres (X)`;
	});

	studioChkHandle?.addEventListener('change', () => {
		shareState.showHandle = studioChkHandle.checked;
		if (studioHandleInput) studioHandleInput.hidden = !studioChkHandle.checked;
		refreshAll();
	});

	studioHandleInput?.addEventListener('input', () => {
		shareState.handle = studioHandleInput.value;
		refreshAll();
	});

	studioChkMeta?.addEventListener('change', () => {
		shareState.showMeta = studioChkMeta.checked;
		refreshAll();
	});

	studioChkProgress?.addEventListener('change', () => {
		shareState.showProgress = studioChkProgress.checked;
		refreshAll();
	});

	async function handleDownload(): Promise<void> {
		const input = getCurrentCardInput();
		const slugTitle = bookTitle
			.toLowerCase()
			.replace(/[^a-z0-9]+/g, '-')
			.replace(/^-|-$/g, '')
			.slice(0, 32) || 'ignit';
		const filename = `ignit-${slugTitle}-${input.ratio.replace(':', 'x')}.png`;
		setStatus('Generando PNG…');
		try {
			await exportSocialCardPng(input, filename);
			setStatus(`PNG ${input.ratio} descargado.`);
		} catch {
			setStatus('No se pudo exportar el PNG en este navegador.');
		}
	}

	document.getElementById('drawerDownloadBtn')?.addEventListener('click', handleDownload);
	document.getElementById('studioDownloadBtn')?.addEventListener('click', handleDownload);

	function openNetworkIntent(network: SocialNetwork): void {
		const input = getCurrentCardInput();
		const hook = SOCIAL_HOOKS.find((h) => h.id === shareState.hookId)?.text ?? SOCIAL_HOOKS[0].text;
		const text =
			studioCaptionInput?.value.trim() ||
			buildShareCopy({
				mode: input.mode,
				quote: input.quote,
				title: bookTitle,
				author: bookAuthor,
				hook,
				url: shareUrl,
				pct: input.pct,
			});
		const intentUrl = buildSocialIntentUrl(network, text, shareUrl);
		window.open(intentUrl, '_blank', 'noopener,noreferrer');
		setStatus(`Abriendo compositor de ${network.toUpperCase()}…`);
	}

	document.querySelectorAll<HTMLButtonElement>('[data-share-net], [data-studio-net]').forEach((btn) => {
		btn.addEventListener('click', () => {
			const net = (btn.dataset.shareNet || btn.dataset.studioNet) as SocialNetwork;
			openNetworkIntent(net);
		});
	});

	document.getElementById('drawerCopyLinkBtn')?.addEventListener('click', async () => {
		try {
			await navigator.clipboard.writeText(shareUrl);
			setStatus('Link del libro copiado.');
		} catch {
			setStatus('No se pudo copiar el link.');
		}
	});

	document.getElementById('studioCopyTextBtn')?.addEventListener('click', async () => {
		const text = studioCaptionInput?.value.trim() || shareUrl;
		try {
			await navigator.clipboard.writeText(text);
			setStatus('Texto y link copiados.');
		} catch {
			setStatus('No se pudo copiar el texto.');
		}
	});
}
