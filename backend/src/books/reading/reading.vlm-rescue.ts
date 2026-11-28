import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { assessTextLegibility } from './reading.legibility.js';
import { classifyMoodAndCues } from './reading.mood.js';
import { isCorruptStrippedGlyphText, isOcrNoiseArtifact } from './reading.noise.js';
import type { BookReadingDocument, ReadingChunk, ReadingChunkType } from './reading.types.js';

const execFileAsync = promisify(execFile);
const MAX_VLM_PAGES = 12;
const VLM_TIMEOUT_MS = 20_000;
const ALLOWED_VLM_TYPES = new Set<ReadingChunkType>([
  'para',
  'heading',
  'verse',
  'quote',
  'list',
  'code',
  'table',
  'footnote',
  'caption',
  'meta',
]);

export interface VlmRescueConfig {
  enabled: boolean;
  baseUrl: string;
  apiKey: string;
  model: string;
}

export interface VlmPageBlock {
  type: ReadingChunkType;
  text: string;
  level?: 1 | 2 | 3;
  headers?: string[];
  rows?: string[][];
}

export function resolveVlmRescueConfig(
  env: NodeJS.ProcessEnv = process.env,
): VlmRescueConfig | null {
  if (env.VLM_RESCUE_ENABLED !== 'true') return null;
  const apiKey = env.VLM_RESCUE_API_KEY?.trim() || env.AI_API_KEY?.trim();
  const baseUrl = (env.VLM_RESCUE_BASE_URL?.trim() || env.AI_BASE_URL?.trim() || 'https://api.openai.com/v1').replace(/\/+$/, '');
  const model = env.VLM_RESCUE_MODEL?.trim() || 'gpt-4o-mini';
  if (!apiKey) return null;
  return { enabled: true, baseUrl, apiKey, model };
}

/**
 * Identifies pages whose chunks STILL fail legibility/corruption gates after
 * deterministic XML + hOCR rescue, capping escalation to <= 12 pages.
 */
export function detectPagesNeedingVlmRescue(doc: BookReadingDocument): number[] {
  const byPage = new Map<number, ReadingChunk[]>();
  for (const c of doc.chunks) {
    const list = byPage.get(c.page) ?? [];
    list.push(c);
    byPage.set(c.page, list);
  }

  const flagged: number[] = [];
  for (const [page, chunks] of byPage) {
    const combined = chunks.map((c) => c.text).join(' ').trim();
    if (!combined) continue;
    const nonWs = combined.replace(/\s+/g, '').length;
    const hasCorruptChunk = chunks.some(
      (c) =>
        c.text.includes('\uFFFD') ||
        isCorruptStrippedGlyphText(c.text, c.type) ||
        isOcrNoiseArtifact(c.text, c.type),
    );
    const lowLegibility = nonWs >= 120 && !assessTextLegibility(combined).legible;
    if (hasCorruptChunk || lowLegibility) {
      flagged.push(page);
    }
  }
  return flagged.slice(0, MAX_VLM_PAGES);
}

export function parseVlmBlocksResponse(rawPayload: unknown): VlmPageBlock[] | null {
  try {
    const content =
      typeof rawPayload === 'string'
        ? rawPayload
        : (rawPayload as { choices?: Array<{ message?: { content?: string } }> })?.choices?.[0]?.message?.content;
    if (typeof content !== 'string' || !content.trim()) return null;
    const parsed = JSON.parse(content) as { blocks?: unknown[] };
    if (!parsed || !Array.isArray(parsed.blocks)) return null;

    const blocks: VlmPageBlock[] = [];
    for (const raw of parsed.blocks) {
      if (!raw || typeof raw !== 'object') continue;
      const item = raw as Record<string, unknown>;
      const type = typeof item.type === 'string' && ALLOWED_VLM_TYPES.has(item.type as ReadingChunkType)
        ? (item.type as ReadingChunkType)
        : 'para';
      const text = typeof item.text === 'string' ? item.text.trim() : '';
      if (!text) continue;
      const block: VlmPageBlock = { type, text };
      if (type === 'heading' && (item.level === 1 || item.level === 2 || item.level === 3)) {
        block.level = item.level;
      }
      if (type === 'table' && Array.isArray(item.rows)) {
        block.rows = item.rows
          .filter((r): r is unknown[] => Array.isArray(r))
          .map((r) => r.map((cell) => String(cell ?? '').trim()));
        if (Array.isArray(item.headers)) {
          block.headers = item.headers.map((cell) => String(cell ?? '').trim());
        }
      }
      blocks.push(block);
    }
    return blocks.length > 0 ? blocks : null;
  } catch {
    return null;
  }
}

async function renderPagePngBase64(pdfPath: string, pageNum: number): Promise<string | null> {
  const dir = await mkdtemp(join(tmpdir(), 'ignit-vlm-'));
  try {
    const prefix = join(dir, 'page');
    await execFileAsync(
      '/usr/bin/pdftoppm',
      ['-png', '-r', '150', '-f', String(pageNum), '-l', String(pageNum), pdfPath, prefix],
      { timeout: 15_000 },
    );
    const padded = String(pageNum).padStart(String(pageNum).length, '0');
    const candidates = [join(dir, `page-${pageNum}.png`), join(dir, `page-${padded}.png`)];
    for (const file of candidates) {
      try {
        const buf = await readFile(file);
        return buf.toString('base64');
      } catch {
        // try next candidate
      }
    }
    return null;
  } catch {
    return null;
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => undefined);
  }
}

export interface VlmRescueOptions {
  env?: NodeJS.ProcessEnv;
  fetchImpl?: typeof fetch;
  renderPagePng?: (pdfPath: string, pageNum: number) => Promise<string | null>;
}

/**
 * Escalates ONLY pages that remain illegible/corrupt after XML + hOCR rescue
 * to a Vision-Language Model returning strict JSON blocks, falling back cleanly
 * to the existing document on any error, timeout, or invalid schema.
 */
export async function applySelectiveVlmRescue(
  doc: BookReadingDocument,
  pdfPath: string,
  options: VlmRescueOptions = {},
): Promise<BookReadingDocument> {
  const config = resolveVlmRescueConfig(options.env ?? process.env);
  if (!config) return doc;

  const targetPages = detectPagesNeedingVlmRescue(doc);
  if (targetPages.length === 0) return doc;

  const fetchImpl = options.fetchImpl ?? globalThis.fetch;
  const renderPng = options.renderPagePng ?? renderPagePngBase64;
  const rescuedByPage = new Map<number, ReadingChunk[]>();

  for (const pageNum of targetPages) {
    try {
      const b64 = await renderPng(pdfPath, pageNum);
      if (!b64) continue;
      const response = await fetchImpl(`${config.baseUrl}/chat/completions`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${config.apiKey}`,
        },
        body: JSON.stringify({
          model: config.model,
          response_format: { type: 'json_object' },
          temperature: 0,
          messages: [
            {
              role: 'system',
              content:
                'Extract the page reading blocks strictly as JSON {"blocks":[{"type":"para|heading|verse|quote|list|code|table|footnote|caption|meta","text":"...","level":1|2|3,"headers":[],"rows":[[]]}]}. Preserve exact language.',
            },
            {
              role: 'user',
              content: [
                { type: 'text', text: `Page ${pageNum}` },
                { type: 'image_url', image_url: { url: `data:image/png;base64,${b64}` } },
              ],
            },
          ],
        }),
        signal: AbortSignal.timeout(VLM_TIMEOUT_MS),
      });
      if (!response.ok) continue;
      const blocks = parseVlmBlocksResponse(await response.json());
      if (!blocks) continue;

      let offset = 0;
      const chunks: ReadingChunk[] = blocks.map((b, idx) => {
        const { mood, cues } = classifyMoodAndCues(b.text, idx);
        const chunk: ReadingChunk = {
          id: `p${String(pageNum).padStart(4, '0')}.${String(Math.min(9999, offset)).padStart(4, '0')}`,
          type: b.type,
          page: pageNum,
          offset,
          text: b.text,
          mood,
          cues,
          ...(b.level ? { level: b.level } : {}),
          ...(b.headers ? { headers: b.headers } : {}),
          ...(b.rows ? { rows: b.rows } : {}),
        };
        offset += b.text.length + 2;
        return chunk;
      });
      rescuedByPage.set(pageNum, chunks);
    } catch {
      // Deterministic fallback: keep existing page chunks
    }
  }

  if (rescuedByPage.size === 0) return doc;

  const nextChunks: ReadingChunk[] = [];
  const emittedPages = new Set<number>();
  for (const c of doc.chunks) {
    const replacement = rescuedByPage.get(c.page);
    if (replacement) {
      if (!emittedPages.has(c.page)) {
        nextChunks.push(...replacement);
        emittedPages.add(c.page);
      }
      continue;
    }
    nextChunks.push(c);
  }

  return { ...doc, chunks: nextChunks };
}
