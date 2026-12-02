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

type LineBand = {
  y: number;
  baseFontSize: number;
  items: PositionedItem[];
  minX: number;
  maxX: number;
};

const SUBSCRIPT_MAP: Record<string, string> = {
  '0': '₀', '1': '₁', '2': '₂', '3': '₃', '4': '₄',
  '5': '₅', '6': '₆', '7': '₇', '8': '₈', '9': '₉',
  '+': '₊', '-': '₋', '=': '₌', '(': '₍', ')': '₎',
  a: 'ₐ', e: 'ₑ', i: 'ᵢ', j: 'ⱼ', k: 'ₖ', l: 'ₗ',
  m: 'ₘ', n: 'ₙ', o: 'ₒ', p: 'ₚ', s: 'ₛ', t: 'ₜ', x: 'ₓ',
};

const SUPERSCRIPT_MAP: Record<string, string> = {
  '0': '⁰', '1': '¹', '2': '²', '3': '³', '4': '⁴',
  '5': '⁵', '6': '⁶', '7': '⁷', '8': '⁸', '9': '⁹',
  '+': '⁺', '-': '⁻', '=': '⁼', '(': '⁽', ')': '⁾',
  i: 'ⁱ', n: 'ⁿ',
};

function mapScriptChars(text: string, table: Record<string, string>): string | null {
  let mapped = '';
  for (const ch of text) {
    if (ch === ' ') continue;
    const sub = table[ch];
    if (!sub) return null;
    mapped += sub;
  }
  return mapped || null;
}

function classifyScript(
  item: PositionedItem,
  baseY: number,
  baseFontSize: number,
): 'sub' | 'sup' | null {
  if (item.fontSize > baseFontSize * 0.85) return null;
  const dy = item.y - baseY;
  const minOffset = Math.max(1.5, baseFontSize * 0.15);
  if (dy <= -minOffset) return 'sub';
  if (dy >= minOffset) return 'sup';
  return null;
}

function assemblePdfJsLine(
  items: readonly PositionedItem[],
  baseY: number,
  baseFontSize: number,
  compactTabs = false,
): string {
  if (items.length === 0) return '';
  const sorted = [...items].sort((a, b) => a.x - b.x || b.y - a.y);
  let out = '';
  let prev: PositionedItem | null = null;
  let lastBaselineEnd = 0;

  for (const item of sorted) {
    let text = item.str;
    if (!text.trim()) continue;

    const scriptKind = classifyScript(item, baseY, baseFontSize);
    if (scriptKind) {
      const trimmed = text.trim();
      const mapped = mapScriptChars(
        trimmed,
        scriptKind === 'sub' ? SUBSCRIPT_MAP : SUPERSCRIPT_MAP,
      );
      if (mapped && out.length > 0) {
        out = out.replace(/ +$/, '') + mapped;
        prev = item;
        continue;
      }
    }

    if (prev) {
      const prevItem: PositionedItem = prev;
      const fontSize = Math.max(prevItem.fontSize, item.fontSize, 8);
      const prevEnd = prevItem.x + prevItem.width;
      const gap = item.x - prevEnd;

      // Exact faux-bold / drop-shadow duplicate rendered at nearly identical X.
      if (
        Math.abs(item.x - prevItem.x) <= Math.max(1.5, fontSize * 0.2) &&
        Math.abs(item.y - prevItem.y) <= 2.5 &&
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
            lastBaselineEnd = Math.max(lastBaselineEnd, prev.x + prev.width);
            continue;
          }
        }
      }

      const tabThreshold = compactTabs
        ? Math.max(6, fontSize * 0.65)
        : Math.max(16, fontSize * 1.5);
      const needsTab =
        prevItem.width > 0 &&
        gap >= tabThreshold &&
        !/\s$/.test(out) &&
        !/^\s/.test(text);
      const effectiveGap =
        classifyScript(prevItem, baseY, baseFontSize) && !/^[),.;!?\]}]/.test(text)
          ? Math.max(gap, item.x - lastBaselineEnd - prevItem.width)
          : gap;
      const needsSpace =
        !needsTab &&
        (prevItem.width > 0
          ? effectiveGap > Math.max(1.2, fontSize * 0.14) && !/\s$/.test(out) && !/^\s/.test(text)
          : !/\s$/.test(out) && !/^\s/.test(text));

      if (needsTab) {
        out += '\t';
      } else if (needsSpace) {
        out += ' ';
      }
    }

    out += text;
    prev = item;
    if (!scriptKind) {
      lastBaselineEnd = Math.max(lastBaselineEnd, item.x + item.width);
    }
  }

  return out.replace(/ +/g, ' ').trim();
}

function buildLineBands(positioned: readonly PositionedItem[]): LineBand[] {
  const bands: LineBand[] = [];
  let currentY = positioned[0].y;
  let currentBaseFont = positioned[0].fontSize;
  let currentItems: PositionedItem[] = [];

  const flushCurrent = (): void => {
    const nonEmpty = currentItems.filter((it) => it.str.trim().length > 0);
    if (nonEmpty.length === 0) {
      currentItems = [];
      return;
    }
    let minX = Infinity;
    let maxX = -Infinity;
    for (const it of nonEmpty) {
      if (it.x < minX) minX = it.x;
      if (it.x + it.width > maxX) maxX = it.x + it.width;
    }
    bands.push({ y: currentY, baseFontSize: currentBaseFont, items: nonEmpty, minX, maxX });
    currentItems = [];
  };

  for (const item of positioned) {
    const trimmed = item.str.trim();
    if (!trimmed) {
      if (item.hasEol && currentItems.length > 0) flushCurrent();
      continue;
    }

    // Check if an out-of-stream subscript/superscript arrived right after hasEOL flushed the line.
    if (currentItems.length === 0 && bands.length > 0) {
      const prevBand = bands[bands.length - 1];
      const dyPrev = Math.abs(item.y - prevBand.y);
      if (
        prevBand.baseFontSize <= 16 &&
        item.fontSize <= 10 &&
        item.fontSize <= prevBand.baseFontSize * 0.85 &&
        dyPrev <= Math.max(5.5, prevBand.baseFontSize * 0.65) &&
        item.x >= prevBand.minX - 4 &&
        item.x <= prevBand.maxX + 12
      ) {
        prevBand.items.push(item);
        prevBand.minX = Math.min(prevBand.minX, item.x);
        prevBand.maxX = Math.max(prevBand.maxX, item.x + item.width);
        continue;
      }
    }

    const dy = Math.abs(item.y - currentY);
    const isInlineScript =
      currentItems.length > 0 &&
      item.fontSize <= currentBaseFont * 0.85 &&
      dy <= Math.max(5.5, currentBaseFont * 0.65);

    if (dy > Math.max(3.5, currentBaseFont * 0.42) && currentItems.length > 0 && !isInlineScript) {
      flushCurrent();
      currentY = item.y;
      currentBaseFont = item.fontSize;
    } else if (currentItems.length === 0) {
      currentY = item.y;
      currentBaseFont = item.fontSize;
    } else if (!isInlineScript) {
      currentBaseFont = Math.max(currentBaseFont, item.fontSize);
    }

    currentItems.push(item);
    if (item.hasEol) {
      flushCurrent();
    }
  }

  if (currentItems.length > 0) {
    flushCurrent();
  }
  return bands;
}

function findBandWideGutter(
  band: LineBand,
): { leftMaxX: number; rightMinX: number } | null {
  const sorted = [...band.items].sort((a, b) => a.x - b.x);
  if (sorted.length < 3) return null;
  const minGutter = Math.max(36, band.baseFontSize * 3.5);
  let best: { leftMaxX: number; rightMinX: number; width: number } | null = null;

  for (let i = 1; i < sorted.length; i += 1) {
    const leftEnd = sorted[i - 1].x + sorted[i - 1].width;
    const rightStart = sorted[i].x;
    const gap = rightStart - leftEnd;
    if (gap >= minGutter) {
      const leftCount = i;
      const rightCount = sorted.length - i;
      // Require both sides to have >=2 items so 2-column tables and TOCs stay together.
      if (leftCount >= 2 && rightCount >= 2 && (!best || gap > best.width)) {
        best = { leftMaxX: leftEnd, rightMinX: rightStart, width: gap };
      }
    }
  }
  return best ? { leftMaxX: best.leftMaxX, rightMinX: best.rightMinX } : null;
}

function splitSideBySideBands(bands: LineBand[]): LineBand[][] {
  const blocks: LineBand[][] = [];
  let i = 0;

  while (i < bands.length) {
    const firstGutter = findBandWideGutter(bands[i]);
    if (!firstGutter) {
      const plain: LineBand[] = [bands[i]];
      i += 1;
      while (i < bands.length && !findBandWideGutter(bands[i])) {
        plain.push(bands[i]);
        i += 1;
      }
      blocks.push(plain);
      continue;
    }

    let overlapLeft = firstGutter.leftMaxX;
    let overlapRight = firstGutter.rightMinX;
    let j = i + 1;
    while (j < bands.length) {
      const g = findBandWideGutter(bands[j]);
      if (!g) break;
      const nextLeft = Math.max(overlapLeft, g.leftMaxX);
      const nextRight = Math.min(overlapRight, g.rightMinX);
      if (nextRight - nextLeft < 18) break;
      overlapLeft = nextLeft;
      overlapRight = nextRight;
      j += 1;
    }

    if (j - i >= 3) {
      const splitX = (overlapLeft + overlapRight) / 2;
      const leftBlock: LineBand[] = [];
      const rightBlock: LineBand[] = [];
      for (let k = i; k < j; k += 1) {
        const b = bands[k];
        const leftItems = b.items.filter((it) => it.x < splitX);
        const rightItems = b.items.filter((it) => it.x >= splitX);
        if (leftItems.length > 0) {
          leftBlock.push({
            ...b,
            items: leftItems,
            minX: Math.min(...leftItems.map((it) => it.x)),
            maxX: Math.max(...leftItems.map((it) => it.x + it.width)),
          });
        }
        if (rightItems.length > 0) {
          rightBlock.push({
            ...b,
            items: rightItems,
            minX: Math.min(...rightItems.map((it) => it.x)),
            maxX: Math.max(...rightItems.map((it) => it.x + it.width)),
          });
        }
      }
      if (leftBlock.length > 0) blocks.push(leftBlock);
      if (rightBlock.length > 0) blocks.push(rightBlock);
    } else {
      blocks.push(bands.slice(i, j));
    }
    i = j;
  }

  return blocks;
}

function bandCompactColStarts(band: LineBand): number[] {
  const sorted = [...band.items].sort((a, b) => a.x - b.x);
  if (sorted.length < 2) return [];
  const threshold = Math.max(6, band.baseFontSize * 0.65);
  const starts: number[] = [sorted[0].x];
  for (let i = 1; i < sorted.length; i += 1) {
    const gap = sorted[i].x - (sorted[i - 1].x + sorted[i - 1].width);
    if (gap >= threshold) {
      starts.push(sorted[i].x);
    }
  }
  return starts.length >= 2 ? starts : [];
}

function detectCompactTableBandMask(bands: readonly LineBand[]): boolean[] {
  const mask = Array.from({ length: bands.length }, () => false);
  const colLists = bands.map(bandCompactColStarts);

  let i = 0;
  while (i < bands.length) {
    if (colLists[i].length < 2) {
      i += 1;
      continue;
    }
    let j = i + 1;
    const anchorCols = colLists[i];
    while (j < bands.length && colLists[j].length >= 2) {
      const aligned = colLists[j].filter((x) =>
        anchorCols.some((ax) => Math.abs(ax - x) <= 5),
      ).length;
      if (aligned < 2) break;
      j += 1;
    }
    if (j - i >= 3) {
      for (let k = i; k < j; k += 1) mask[k] = true;
    }
    i = j;
  }

  return mask;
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

  const bands = buildLineBands(positioned);
  if (bands.length === 0) return '';

  const blocks = splitSideBySideBands(bands);
  const blockTexts: string[] = [];

  for (const block of blocks) {
    const compactMask = detectCompactTableBandMask(block);
    const lines: { y: number; text: string }[] = [];
    for (let i = 0; i < block.length; i += 1) {
      const text = assemblePdfJsLine(
        block[i].items,
        block[i].y,
        block[i].baseFontSize,
        compactMask[i],
      );
      if (text) lines.push({ y: block[i].y, text });
    }
    if (lines.length === 0) continue;
    const out: string[] = [lines[0].text];
    for (let i = 1; i < lines.length; i += 1) {
      const gap = Math.abs(lines[i - 1].y - lines[i].y);
      out.push(gap > 20 ? `\n\n${lines[i].text}` : `\n${lines[i].text}`);
    }
    blockTexts.push(out.join(''));
  }

  return blockTexts.join('\n\n');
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
