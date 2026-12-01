import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';

const require = createRequire(import.meta.url);

function resolveCmapDir(): string | undefined {
  try {
    const pkgPath = require.resolve('pdfjs-dist/package.json');
    const cmapsDir = join(dirname(pkgPath), 'cmaps');
    if (existsSync(cmapsDir)) {
      return cmapsDir.endsWith('/') ? cmapsDir : `${cmapsDir}/`;
    }
  } catch {
    // Optional CMap directory; pdfjs-dist still handles embedded /ToUnicode CMaps without it.
  }
  return undefined;
}

type PositionedItem = {
  str: string;
  x: number;
  y: number;
  width: number;
  fontSize: number;
  hasEol: boolean;
};

function assemblePdfJsLine(items: readonly PositionedItem[]): string {
  if (items.length === 0) return '';
  let out = '';
  let prev: PositionedItem | null = null;

  for (const item of items) {
    let text = item.str;
    if (!text.trim()) continue;

    if (prev) {
      const prevItem: PositionedItem = prev;
      const fontSize = Math.max(prevItem.fontSize, item.fontSize, 8);
      const prevEnd = prevItem.x + prevItem.width;
      const gap = item.x - prevEnd;

      // Exact faux-bold / drop-shadow duplicate rendered at nearly identical X.
      if (
        Math.abs(item.x - prevItem.x) <= Math.max(1.5, fontSize * 0.2) &&
        text.trim() === prevItem.str.trim()
      ) {
        continue;
      }

      // Overlapping trailing/boundary glyph duplicate (e.g. "Como" + "o hemos", or "socket" + "t").
      if (prevItem.width > 0 && gap < -0.5) {
        const prevLast = out.slice(-1);
        const nextFirst = text.slice(0, 1);
        if (prevLast && prevLast === nextFirst && !/\s/.test(prevLast)) {
          text = text.slice(1);
          if (!text) {
            prev = {
              ...prevItem,
              width: Math.max(prevItem.width, item.x + item.width - prevItem.x),
            };
            continue;
          }
        }
      }

      const needsTab =
        prevItem.width > 0 &&
        gap >= Math.max(16, fontSize * 1.5) &&
        !/\s$/.test(out) &&
        !/^\s/.test(text);
      const needsSpace =
        !needsTab &&
        (prevItem.width > 0
          ? gap > Math.max(1.2, fontSize * 0.14) && !/\s$/.test(out) && !/^\s/.test(text)
          : !/\s$/.test(out) && !/^\s/.test(text));

      if (needsTab) {
        out += '\t';
      } else if (needsSpace) {
        out += ' ';
      }
    }

    out += text;
    prev = item;
  }

  return out.replace(/ +/g, ' ').trim();
}

export function groupTextItemsIntoPageText(items: unknown[]): string {
  const positioned: PositionedItem[] = [];
  for (const raw of items) {
    if (!raw || typeof raw !== 'object') continue;
    const item = raw as { str?: unknown; transform?: unknown; width?: unknown; hasEOL?: unknown };
    if (typeof item.str !== 'string') continue;
    const transform = Array.isArray(item.transform) ? item.transform : null;
    const x = transform && typeof transform[4] === 'number' ? transform[4] : 0;
    const y = transform && typeof transform[5] === 'number' ? transform[5] : 0;
    const scaleX = transform && typeof transform[0] === 'number' ? transform[0] : 0;
    const skewY = transform && typeof transform[1] === 'number' ? transform[1] : 0;
    const scaleY = transform && typeof transform[3] === 'number' ? Math.abs(transform[3]) : 0;
    const fontSize = Math.hypot(scaleX, skewY) || scaleY || 10;
    const width = typeof item.width === 'number' && Number.isFinite(item.width) ? item.width : 0;
    positioned.push({
      str: item.str,
      x,
      y,
      width,
      fontSize,
      hasEol: item.hasEOL === true,
    });
  }

  if (positioned.length === 0) return '';

  const lines: { y: number; text: string }[] = [];
  let currentY = positioned[0].y;
  let currentItems: PositionedItem[] = [];

  for (const item of positioned) {
    const dy = Math.abs(item.y - currentY);
    if (dy > 3.5 && currentItems.length > 0) {
      const lineText = assemblePdfJsLine(currentItems);
      if (lineText) lines.push({ y: currentY, text: lineText });
      currentItems = [];
      currentY = item.y;
    } else if (currentItems.length === 0) {
      currentY = item.y;
    }
    if (item.str.trim().length > 0) {
      currentItems.push(item);
    }
    if (item.hasEol && currentItems.length > 0) {
      const lineText = assemblePdfJsLine(currentItems);
      if (lineText) lines.push({ y: currentY, text: lineText });
      currentItems = [];
    }
  }

  if (currentItems.length > 0) {
    const lineText = assemblePdfJsLine(currentItems);
    if (lineText) lines.push({ y: currentY, text: lineText });
  }

  if (lines.length === 0) return '';

  const out: string[] = [lines[0].text];
  for (let i = 1; i < lines.length; i += 1) {
    const gap = Math.abs(lines[i - 1].y - lines[i].y);
    out.push(gap > 20 ? `\n\n${lines[i].text}` : `\n${lines[i].text}`);
  }
  return out.join('');
}

/**
 * Extracts per-page text in pure Node.js using `pdfjs-dist`, properly decoding
 * `/ToUnicode` CMaps and custom font encodings even when `poppler-utils` is
 * unavailable (e.g. Render Node runtime).
 */
export async function extractPagesWithPdfJs(buffer: Buffer): Promise<string[] | null> {
  const cMapUrl = resolveCmapDir();
  let loadingTask: ReturnType<typeof getDocument> | null = null;
  let doc: Awaited<ReturnType<typeof getDocument>['promise']> | null = null;

  try {
    loadingTask = getDocument({
      data: new Uint8Array(buffer),
      ...(cMapUrl ? { cMapUrl, cMapPacked: true } : {}),
      useSystemFonts: true,
      disableFontFace: true,
      verbosity: 0,
    });
    doc = await loadingTask.promise;

    const pages: string[] = [];
    for (let pageNum = 1; pageNum <= doc.numPages; pageNum += 1) {
      const page = await doc.getPage(pageNum);
      try {
        const content = await page.getTextContent();
        pages.push(groupTextItemsIntoPageText(content.items));
      } finally {
        page.cleanup();
      }
    }

    return pages.length > 0 ? pages : null;
  } catch {
    return null;
  } finally {
    await loadingTask?.destroy().catch(() => undefined);
  }
}
