import { readFile } from 'node:fs/promises';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import type { BookReadingDocument, ReadingChunk } from './reading.types.js';

export interface PdfOutlineEntry {
  title: string;
  page: number;
  level: 1 | 2 | 3;
}

type RawOutlineNode = {
  title?: unknown;
  dest?: unknown;
  items?: unknown;
};

type PdfDocLike = {
  numPages: number;
  getOutline: () => Promise<RawOutlineNode[] | null>;
  getDestination: (id: string) => Promise<unknown[] | null>;
  getPageIndex: (ref: unknown) => Promise<number>;
};

async function resolveOutlinePage(
  doc: PdfDocLike,
  dest: unknown,
): Promise<number | null> {
  try {
    const resolved =
      typeof dest === 'string'
        ? await doc.getDestination(dest)
        : Array.isArray(dest)
          ? dest
          : null;
    if (!resolved || resolved.length === 0 || !resolved[0]) return null;
    const ref = resolved[0];
    if (typeof ref === 'number' && Number.isInteger(ref) && ref >= 0) {
      return ref + 1 <= doc.numPages ? ref + 1 : null;
    }
    const pageIndex = await doc.getPageIndex(ref);
    const page = pageIndex + 1;
    return Number.isInteger(page) && page >= 1 && page <= doc.numPages ? page : null;
  } catch {
    return null;
  }
}

async function flattenOutlineNodes(
  doc: PdfDocLike,
  nodes: RawOutlineNode[],
  depth: number,
  out: PdfOutlineEntry[],
): Promise<void> {
  const level: 1 | 2 | 3 = depth <= 1 ? 1 : depth === 2 ? 2 : 3;
  for (const node of nodes) {
    if (out.length >= 500) break;
    const rawTitle = typeof node.title === 'string' ? node.title.replace(/\s+/g, ' ').trim() : '';
    if (rawTitle) {
      const page = await resolveOutlinePage(doc, node.dest);
      if (page !== null) {
        out.push({ title: rawTitle, page, level });
      }
    }
    if (Array.isArray(node.items) && node.items.length > 0) {
      await flattenOutlineNodes(doc, node.items as RawOutlineNode[], depth + 1, out);
    }
  }
}

export async function extractPdfOutlinesFromBuffer(
  buffer: Buffer,
): Promise<PdfOutlineEntry[]> {
  let loadingTask: ReturnType<typeof getDocument> | null = null;
  try {
    loadingTask = getDocument({
      data: new Uint8Array(buffer),
      useSystemFonts: true,
      disableFontFace: true,
      verbosity: 0,
    });
    const doc = (await loadingTask.promise) as unknown as PdfDocLike;
    const rawOutline = await doc.getOutline();
    if (!Array.isArray(rawOutline) || rawOutline.length === 0) return [];
    const entries: PdfOutlineEntry[] = [];
    await flattenOutlineNodes(doc, rawOutline, 1, entries);
    return entries;
  } catch {
    return [];
  } finally {
    await loadingTask?.destroy().catch(() => undefined);
  }
}

export async function extractPdfOutlines(pdfPath: string): Promise<PdfOutlineEntry[]> {
  try {
    const buffer = await readFile(pdfPath);
    return await extractPdfOutlinesFromBuffer(buffer);
  } catch {
    return [];
  }
}

function normalizeHeadingKey(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

/**
 * Applies native PDF `/Outlines` bookmarks to a normalized reading document:
 * replaces heuristic TOC chunks when >=2 valid outline entries exist, and
 * aligns matching heading levels on the target pages.
 */
export function applyPdfOutlinesToDocument(
  doc: BookReadingDocument,
  outlines: PdfOutlineEntry[],
): BookReadingDocument {
  if (outlines.length < 2) {
    return doc;
  }

  const outlineText = outlines.map((o) => `${o.title}\t${o.page}`).join('\n');
  const firstHeuristicToc = doc.chunks.find((c) => c.type === 'toc');
  const tocPage = firstHeuristicToc?.page ?? 1;

  const byKey = new Map<string, PdfOutlineEntry>();
  for (const entry of outlines) {
    const key = normalizeHeadingKey(entry.title);
    if (key && !byKey.has(key)) {
      byKey.set(key, entry);
    }
  }

  const nextChunks: ReadingChunk[] = [];
  let insertedToc = false;

  for (const chunk of doc.chunks) {
    if (chunk.type === 'toc') {
      if (!insertedToc) {
        nextChunks.push({
          ...chunk,
          type: 'toc',
          zone: 'toc',
          text: outlineText,
          runs: undefined,
        });
        insertedToc = true;
      }
      continue;
    }

    const key = normalizeHeadingKey(chunk.text);
    const matched = key ? byKey.get(key) : undefined;
    if (
      matched &&
      Math.abs(chunk.page - matched.page) <= 1 &&
      (chunk.type === 'heading' || (chunk.type === 'para' && chunk.text.length <= 140))
    ) {
      nextChunks.push({
        ...chunk,
        type: 'heading',
        level: matched.level,
      });
      continue;
    }

    nextChunks.push(chunk);
  }

  if (!insertedToc) {
    const firstBodyIdx = nextChunks.findIndex((c) => c.zone === 'body');
    const insertAt = firstBodyIdx >= 0 ? firstBodyIdx : 0;
    nextChunks.splice(insertAt, 0, {
      id: `p${String(tocPage).padStart(4, '0')}.0000`,
      type: 'toc',
      zone: 'toc',
      page: tocPage,
      offset: 0,
      text: outlineText,
      mood: 'espera',
      cues: [],
    });
  }

  return {
    ...doc,
    chunks: nextChunks,
  };
}
