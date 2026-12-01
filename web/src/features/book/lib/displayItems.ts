import type { ReadingChunk } from '../../../entities/book/types';

import {
	normalizeListItemText,
	prepareChunkText,
	type BookDisplayItem,
	type PreparedBookDisplay,
} from './displayModel';
import { isDialogueText, looksLikeSpokenProse } from './dialogue';
import {
	flushPendingTocHeading,
	pushMetaItem,
	pushTocItem,
	type TocQueueState,
} from './displayQueue';
import {
	classifyFrontmatterHeading,
	extractLeadingChapterMarker,
	inferHeadingLevel,
	isLikelyFalseHeading,
	parseBookOpenerHeading,
	stripFrontmatterIconPrefix,
} from './headings';
import { collectRepeatedEdgeNoise, isNoiseChunk, type ReaderDisplayContext } from './noise';
import { diagramPlainText, parseDiagramSpec } from './diagram';
import { parseTocChunk } from './toc';
import {
	collectLegacySectionTocs,
	extractStandaloneTocHeading,
	isStandaloneTocHeading,
	lineMatchesExplicitLeaderOrGap,
} from './tocLines';


/**
 * Normalizes a full book's raw chunks in one linear pass: filters repeated
 * noise, recognizes dotted and non-dotted TOCs (including single-entry or
 * multi-page split TOCs), merges adjacent TOC blocks into one unified list,
 * and assigns global paragraph indices for accurate progressive scroll progress.
 */
export function prepareBookDisplayItems(
	chunks: readonly ReadingChunk[],
	pdfPages: number,
	book?: { title?: string; author?: string } | null,
): PreparedBookDisplay {
	const repeatedNoiseKeys = collectRepeatedEdgeNoise([...chunks], pdfPages, book);
	const context: ReaderDisplayContext = { repeatedNoiseKeys, totalPages: pdfPages };

	const activeChunks: ReadingChunk[] = [];
	for (const chunk of chunks) {
		let cleanedText = prepareChunkText(chunk);
		if (chunk.type === 'heading' || chunk.type === 'para') {
			cleanedText = stripFrontmatterIconPrefix(cleanedText, chunk.page);
		}
		if (!cleanedText || cleanedText.length < 2) continue;
		const effective =
			cleanedText === chunk.text ? chunk : { ...chunk, text: cleanedText, runs: undefined };
		if (isNoiseChunk(effective, book, context)) continue;
		activeChunks.push(effective);
	}

	const items: BookDisplayItem[] = [];
	let totalParas = 0;
	let firstParaAssigned = false;
	let inTocContext = false;

	const tocState: TocQueueState = {};

	// Legacy v1 cache rescue: a numbered section heading (`1.1`) followed by a
	// leaderless TOC block (`¿QUÉ ES ...? 3 1.1.1 ... 4`) was extracted as a
	// heading + paragraph pair. Rebuild the hierarchical TOC rows instead.
	const { rescuedTocEntries, consumedHeadingIds } = collectLegacySectionTocs(activeChunks);

	for (let i = 0; i < activeChunks.length; i += 1) {
		const chunk = activeChunks[i];

		if (consumedHeadingIds.has(chunk.id)) continue;
		const rescuedEntries = rescuedTocEntries.get(chunk.id);
		if (rescuedEntries) {
			pushTocItem(items, chunk, { entries: rescuedEntries.map((entry) => ({ ...entry })) }, tocState);
			inTocContext = true;
			continue;
		}

		const prevIsToc = items.length > 0 && items[items.length - 1].kind === 'toc';

		if (
			(chunk.type === 'heading' || chunk.type === 'para') &&
			isStandaloneTocHeading(chunk.text)
		) {
			const nextChunk = activeChunks[i + 1];
			const nextLooksToc = Boolean(
				nextChunk &&
					(nextChunk.type === 'toc' ||
						parseTocChunk(nextChunk.text, {
							chunkType: nextChunk.type,
							inTocContext: true,
						})),
			);
			if (prevIsToc) {
				// Repeated "Índice" header on continuation page of the same TOC
				inTocContext = true;
				continue;
			}
			if (nextLooksToc) {
				tocState.pendingTocHeading = {
					text: extractStandaloneTocHeading(chunk.text),
					chunkId: chunk.id,
					page: chunk.page,
				};
				inTocContext = true;
				continue;
			}
		}

		let forceSingleEntryToc = false;
		if (!inTocContext && !prevIsToc && chunk.type === 'para' && lineMatchesExplicitLeaderOrGap(chunk.text)) {
			const nextChunk = activeChunks[i + 1];
			if (
				nextChunk &&
				(nextChunk.type === 'toc' ||
					(nextChunk.type === 'para' && lineMatchesExplicitLeaderOrGap(nextChunk.text)))
			) {
				forceSingleEntryToc = true;
			}
		}

		if (inTocContext && /^(?:p[aá]ginas?|p[aá]g\.?)$/i.test(chunk.text.trim())) {
			continue;
		}

		if (chunk.type === 'toc' || chunk.type === 'para') {
			const parsedToc = parseTocChunk(chunk.text, {
				chunkType: chunk.type,
				inTocContext: inTocContext || prevIsToc || forceSingleEntryToc,
			});
			if (parsedToc) {
				pushTocItem(items, chunk, parsedToc, tocState);
				inTocContext = true;
				continue;
			}
			if (chunk.type === 'toc') {
				flushPendingTocHeading(items, tocState);
				inTocContext = false;
				pushMetaItem(items, chunk);
				continue;
			}
		}

		flushPendingTocHeading(items, tocState);
		inTocContext = false;

		if (chunk.type === 'heading') {
			if (chunk.page <= 5) {
				const opener = parseBookOpenerHeading(chunk.text, book);
				if (opener) {
					items.push({
						kind: 'opener',
						chunkId: chunk.id,
						page: chunk.page,
						author: opener.author,
						title: opener.title,
					});
					continue;
				}
			}
			const frontmatter = classifyFrontmatterHeading(chunk.text, chunk.page);
			if (frontmatter === 'dedication') {
				items.push({
					kind: 'dedication',
					chunkId: chunk.id,
					page: chunk.page,
					text: chunk.text,
				});
				continue;
			}
			if (frontmatter === 'meta') {
				pushMetaItem(items, chunk);
				continue;
			}
			if (isLikelyFalseHeading(chunk.text)) {
				const chapter = extractLeadingChapterMarker(chunk.text);
				const isFirstPara = !firstParaAssigned;
				firstParaAssigned = true;
				items.push({
					kind: 'para',
					chunkId: chunk.id,
					page: chunk.page,
					mood: chunk.mood,
					cues: chunk.cues,
					text: chapter ? chapter.rest : chunk.text,
					verse: false,
					chapterMarker: chapter?.marker,
					paraIndex: totalParas,
					isFirstPara,
				});
				totalParas += 1;
				continue;
			}
			const level = inferHeadingLevel(chunk);
			if (
				level === 1 &&
				/^(?:[IVXLCDM]{1,6}|(?:cap[ií]tulo|canto|parte|libro)\s+(?:[IVXLCDM]{1,6}|\d+|primero|segundo|tercero|cuarto|quinto|sexto|s[eé]ptimo|octavo|noveno|d[eé]cimo))$/i.test(
					chunk.text.trim(),
				)
			) {
				firstParaAssigned = false;
			}
			items.push({
				kind: 'heading',
				chunkId: chunk.id,
				page: chunk.page,
				text: chunk.text,
				level,
				...(chunk.align ? { align: chunk.align } : {}),
			});
			continue;
		}

		if (chunk.type === 'dialogue') {
			const runs = chunk.runs && chunk.runs.length > 0 ? chunk.runs : undefined;
			items.push({
				kind: 'dialogue',
				chunkId: chunk.id,
				page: chunk.page,
				mood: chunk.mood,
				cues: chunk.cues,
				text: chunk.text,
				...(runs ? { runs } : {}),
				paraIndex: totalParas,
			});
			totalParas += 1;
			continue;
		}

		if (chunk.type === 'quote') {
			const runs = chunk.runs && chunk.runs.length > 0 ? chunk.runs : undefined;
			items.push({
				kind: isDialogueText(chunk.text) ? 'dialogue' : 'quote',
				chunkId: chunk.id,
				page: chunk.page,
				mood: chunk.mood,
				cues: chunk.cues,
				text: chunk.text,
				...(runs ? { runs } : {}),
				paraIndex: totalParas,
			});
			totalParas += 1;
			continue;
		}

		if (chunk.type === 'list') {
			const sourceItems =
				chunk.items && chunk.items.length > 0 ? chunk.items : chunk.text.split('\n');
			const listItems = sourceItems
				.map(normalizeListItemText)
				.filter((value) => value.length > 0);
			if (listItems.length === 0) continue;
			items.push({
				kind: 'list',
				chunkId: chunk.id,
				page: chunk.page,
				mood: chunk.mood,
				cues: chunk.cues,
				ordered: Boolean(chunk.ordered),
				items: listItems,
				paraIndex: totalParas,
			});
			totalParas += 1;
			continue;
		}

		if (chunk.type === 'code') {
			if (isDialogueText(chunk.text)) {
				items.push({
					kind: 'dialogue',
					chunkId: chunk.id,
					page: chunk.page,
					mood: chunk.mood,
					cues: chunk.cues,
					text: chunk.text,
					paraIndex: totalParas,
				});
				totalParas += 1;
				continue;
			}
			if (!looksLikeSpokenProse(chunk.text)) {
				items.push({
					kind: 'code',
					chunkId: chunk.id,
					page: chunk.page,
					mood: chunk.mood,
					cues: chunk.cues,
					text: chunk.text,
					paraIndex: totalParas,
				});
				totalParas += 1;
				continue;
			}
		}

		if (chunk.type === 'table') {
			const parsedRows =
				chunk.rows && chunk.rows.length > 0
					? chunk.rows
					: chunk.text
							.split('\n')
							.map((line) => line.split(/\t|\s*\|\s*/).map((cell) => cell.trim()).filter(Boolean))
							.filter((row) => row.length > 0);
			const firstRowLooksLikeData =
				parsedRows.length > 1 &&
				parsedRows[0].some((cell) => /\s[–—=]\s/.test(cell) || cell.length > 48);
			const hasExplicitHeaders = Boolean(chunk.headers && chunk.headers.length > 0);
			const promoteFirstRow = !hasExplicitHeaders && parsedRows.length > 1 && !firstRowLooksLikeData;
			const headers = hasExplicitHeaders
				? chunk.headers!
				: promoteFirstRow
					? parsedRows[0]
					: [];
			const rows = hasExplicitHeaders
				? parsedRows
				: promoteFirstRow
					? parsedRows.slice(1)
					: parsedRows;
			items.push({
				kind: 'table',
				chunkId: chunk.id,
				page: chunk.page,
				mood: chunk.mood,
				cues: chunk.cues,
				headers,
				rows,
				text: chunk.text,
				paraIndex: totalParas,
			});
			totalParas += 1;
			continue;
		}

		if (chunk.type === 'footnote') {
			const footnoteRef =
				chunk.footnoteRef ||
				chunk.text.match(/^\[?(\d{1,3})\]?[\s.):-]/)?.[1] ||
				'•';
			const footnoteId = chunk.footnoteId || `fn-${chunk.page}-${footnoteRef}`;
			items.push({
				kind: 'footnote',
				chunkId: chunk.id,
				page: chunk.page,
				footnoteId,
				footnoteRef,
				text: chunk.text,
				...(chunk.runs && chunk.runs.length > 0 ? { runs: chunk.runs } : {}),
			});
			continue;
		}

		if (chunk.type === 'diagram') {
			const spec = parseDiagramSpec(chunk.text);
			if (spec) {
				items.push({
					kind: 'diagram',
					chunkId: chunk.id,
					page: chunk.page,
					spec,
					text: diagramPlainText(spec),
				});
			} else {
				items.push({ kind: 'caption', chunkId: chunk.id, page: chunk.page, text: chunk.text });
			}
			continue;
		}

		if (chunk.type === 'caption') {
			items.push({ kind: 'caption', chunkId: chunk.id, page: chunk.page, text: chunk.text });
			continue;
		}

		if (chunk.type === 'dedication') {
			items.push({ kind: 'dedication', chunkId: chunk.id, page: chunk.page, text: chunk.text });
			continue;
		}

		if (chunk.type === 'meta') {
			if (isDialogueText(chunk.text)) {
				items.push({
					kind: 'dialogue',
					chunkId: chunk.id,
					page: chunk.page,
					mood: chunk.mood,
					cues: chunk.cues,
					text: chunk.text,
					paraIndex: totalParas,
				});
				totalParas += 1;
				continue;
			}
			pushMetaItem(items, chunk);
			continue;
		}

		const isVerse = chunk.type === 'verse';
		if (!isVerse && isDialogueText(chunk.text)) {
			const runs = chunk.runs && chunk.runs.length > 0 ? chunk.runs : undefined;
			items.push({
				kind: 'dialogue',
				chunkId: chunk.id,
				page: chunk.page,
				mood: chunk.mood,
				cues: chunk.cues,
				text: chunk.text,
				...(runs ? { runs } : {}),
				paraIndex: totalParas,
			});
			totalParas += 1;
			continue;
		}
		const chapter = !isVerse ? extractLeadingChapterMarker(chunk.text) : null;
		const paraText = chapter ? chapter.rest : chunk.text;
		const trimmedPara = paraText.trim();
		const letterCount = (trimmedPara.match(/[A-Za-zÁÉÍÓÚÜÑáéíóúüñ]/g) ?? []).length;
		const isFrontmatterCredit =
			chunk.page <= 6 &&
			/^(?:pr[oó]logo\s+y\s+edici[oó]n|traducci[oó]n|posfacio|primera\s+edici[oó]n|dise[ñn]o\s+de)\b/i.test(
				trimmedPara,
			);
		const isProseSentenceOrLong = trimmedPara.length >= 90 || /[.!?…»"]$/.test(trimmedPara);
		const canDropcap =
			chunk.zone !== 'frontmatter' &&
			chunk.zone !== 'toc' &&
			/^[A-ZÁÉÍÓÚÜÑ«"“¡¿—-]/.test(trimmedPara) &&
			letterCount >= 3 &&
			!isFrontmatterCredit &&
			isProseSentenceOrLong;
		const isFirstPara = !firstParaAssigned && !isVerse && canDropcap;
		if (!isVerse && canDropcap) {
			firstParaAssigned = true;
		}
		const runs = chunk.runs && chunk.runs.length > 0 ? chunk.runs : undefined;
		items.push({
			kind: 'para',
			chunkId: chunk.id,
			page: chunk.page,
			mood: chunk.mood,
			cues: chunk.cues,
			text: chapter ? chapter.rest : chunk.text,
			verse: isVerse,
			chapterMarker: chapter?.marker,
			paraIndex: totalParas,
			isFirstPara,
			...(runs ? { runs } : {}),
		});
		totalParas += 1;
	}

	flushPendingTocHeading(items, tocState);

	// Merge broken mid-sentence continuations (e.g. "'... Tengo algo especial" + "que contarte.'")
	// into the preceding dialogue or paragraph block.
	const mergedItems: BookDisplayItem[] = [];
	let normalizedParaIndex = 0;
	for (const item of items) {
		const prev = mergedItems[mergedItems.length - 1];
		if (
			prev &&
			(prev.kind === 'dialogue' || prev.kind === 'para') &&
			(item.kind === 'dialogue' || item.kind === 'para') &&
			!(item.kind === 'para' && (item.verse || item.chapterMarker)) &&
			!/[.!?…»"”’)\]:]\s*$/.test(prev.text) &&
			/^[a-záéíóúüñ]/.test(item.text.trim())
		) {
			const trimmedPrev = prev.text.trimEnd();
			const trimmedCur = item.text.trimStart();
			prev.text = /[a-zA-ZáéíóúüñÁÉÍÓÚÜÑ]{2}-$/.test(trimmedPrev)
				? `${trimmedPrev.slice(0, -1)}${trimmedCur}`
				: `${trimmedPrev} ${trimmedCur}`;
			if (prev.runs || item.runs) {
				prev.runs = undefined;
			}
			continue;
		}
		if ('paraIndex' in item) {
			item.paraIndex = normalizedParaIndex;
			normalizedParaIndex += 1;
		}
		mergedItems.push(item);
	}

	return { items: mergedItems, totalParas: normalizedParaIndex };
}
