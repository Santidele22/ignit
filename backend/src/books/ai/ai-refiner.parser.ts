import { validateDiagramSpec } from '../reading/reading.diagram.js';
import type {
  AiClutterItem,
  BookReadingDocument,
  ReadingChunk,
  ReadingChunkType,
} from '../reading/reading.types.js';
import type { RefinerPatch, RefinementResult } from './ai-refiner.types.js';

const VALID_CHUNK_TYPES = new Set<ReadingChunkType>([
  'para',
  'dialogue',
  'heading',
  'verse',
  'toc',
  'quote',
  'list',
  'dedication',
  'meta',
  'caption',
  'code',
  'table',
  'diagram',
  'footnote',
]);

const VALID_ALIGNS = new Set(['left', 'center', 'right']);

/** Never allow AI `drop` patches to delete long narrative prose (> 200 chars). */
const MAX_DROPPABLE_TEXT_LENGTH = 200;

/** Never allow AI `drop` patches to remove more than 25% of a book's chunks. */
const MAX_DROP_RATIO = 0.25;

/**
 * Parses and validates the LLM JSON patch list. Invalid entries are skipped
 * individually; malformed payloads return an empty array (fail-open).
 */
export function parseRefinerPatches(payload: unknown): RefinerPatch[] {
  const content = extractMessageContent(payload);
  if (!content) return [];

  const obj = parseJsonObject(content);
  if (!obj) return [];

  return validateRefinerPatches(obj.patches);
}

/** Validates an untrusted patch array (from LLM output or manual admin edit). */
export function validateRefinerPatches(rawPatches: unknown): RefinerPatch[] {
  if (!Array.isArray(rawPatches)) return [];

  const patches: RefinerPatch[] = [];
  for (const item of rawPatches) {
    if (typeof item !== 'object' || item === null) continue;
    const rec = item as Record<string, unknown>;
    const op = rec.op;
    const id = typeof rec.id === 'string' ? rec.id.trim() : '';
    if (!id) continue;
    const reason =
      typeof rec.reason === 'string' && rec.reason.trim().length > 0
        ? rec.reason.trim().slice(0, 200)
        : undefined;

    if (op === 'merge') {
      patches.push({ op: 'merge', id });
    } else if (op === 'drop') {
      patches.push({ op: 'drop', id, ...(reason ? { reason } : {}) });
    } else if (op === 'recommend_drop') {
      patches.push({
        op: 'recommend_drop',
        id,
        reason: reason ?? 'Posible artefacto editorial o metadato suelto',
      });
    } else if (op === 'split') {
      const idx = rec.splitAfterIndex;
      if (typeof idx !== 'number' || !Number.isInteger(idx) || idx < 1) continue;
      const nextType =
        typeof rec.nextType === 'string' && VALID_CHUNK_TYPES.has(rec.nextType as ReadingChunkType)
          ? (rec.nextType as ReadingChunkType)
          : undefined;
      patches.push({
        op: 'split',
        id,
        splitAfterIndex: idx,
        ...(nextType ? { nextType } : {}),
      });
    } else if (op === 'flag_corrupt') {
      patches.push({
        op: 'flag_corrupt',
        id,
        reason: reason ?? 'Posible corrupción de glifos o ToUnicode',
      });
    } else if (op === 'reclassify') {
      const type = rec.type;
      if (typeof type !== 'string' || !VALID_CHUNK_TYPES.has(type as ReadingChunkType)) {
        continue;
      }
      const patch: RefinerPatch = {
        op: 'reclassify',
        id,
        type: type as ReadingChunkType,
      };
      if (rec.level === 1 || rec.level === 2 || rec.level === 3) {
        patch.level = rec.level;
      }
      if (typeof rec.align === 'string' && VALID_ALIGNS.has(rec.align)) {
        patch.align = rec.align as 'left' | 'center' | 'right';
      }
      patches.push(patch);
    } else if (op === 'set_diagram') {
      const diagram = validateDiagramSpec(rec.diagram);
      if (!diagram) continue;
      patches.push({ op: 'set_diagram', id, diagram });
    } else if (op === 'set_table') {
      if (!Array.isArray(rec.rows) || rec.rows.length === 0 || rec.rows.length > 60) continue;
      const rows: string[][] = [];
      let validRows = true;
      for (const rawRow of rec.rows) {
        if (!Array.isArray(rawRow) || rawRow.length === 0 || rawRow.length > 10) {
          validRows = false;
          break;
        }
        rows.push(rawRow.map((cell) => String(cell ?? '').replace(/\s+/g, ' ').trim().slice(0, 240)));
      }
      if (!validRows) continue;
      let headers: string[] | undefined;
      if (Array.isArray(rec.headers) && rec.headers.length > 0 && rec.headers.length <= 10) {
        headers = rec.headers.map((cell) => String(cell ?? '').replace(/\s+/g, ' ').trim().slice(0, 120));
      }
      patches.push({ op: 'set_table', id, ...(headers ? { headers } : {}), rows });
    } else if (op === 'repair_text') {
      const text = typeof rec.text === 'string' ? rec.text.trim() : '';
      if (!text || text.length > 8_000) continue;
      const reason = typeof rec.reason === 'string' ? rec.reason.trim().slice(0, 160) : undefined;
      patches.push({ op: 'repair_text', id, text, ...(reason ? { reason } : {}) });
    }
  }

  return patches;
}

/**
 * Applies validated structural patches immutably over `document` and builds
 * the `clutter` list (`dropped` + `recommended`). Author prose is never
 * rewritten.
 */
export function applyRefinementPatches(
  document: BookReadingDocument,
  patches: RefinerPatch[],
  model?: string,
  options: { enforceSafetyLimits?: boolean } = {},
): RefinementResult {
  const enforceSafetyLimits = options.enforceSafetyLimits !== false;
  if (patches.length === 0 || document.chunks.length === 0) {
    return {
      document,
      summary: { applied: false, model, reclassified: 0, merged: 0, dropped: 0 },
    };
  }

  const reclassifyById = new Map<string, Extract<RefinerPatch, { op: 'reclassify' }>>();
  const setDiagramById = new Map<string, Extract<RefinerPatch, { op: 'set_diagram' }>>();
  const setTableById = new Map<string, Extract<RefinerPatch, { op: 'set_table' }>>();
  const repairTextById = new Map<string, Extract<RefinerPatch, { op: 'repair_text' }>>();
  const mergeIds = new Set<string>();
  const dropById = new Map<string, string>();
  const recommendById = new Map<string, string>();
  const splitById = new Map<string, Extract<RefinerPatch, { op: 'split' }>>();
  const flagCorruptById = new Map<string, string>();

  for (const patch of patches) {
    if (patch.op === 'reclassify') reclassifyById.set(patch.id, patch);
    else if (patch.op === 'set_diagram' && !enforceSafetyLimits) setDiagramById.set(patch.id, patch);
    else if (patch.op === 'set_table' && !enforceSafetyLimits) setTableById.set(patch.id, patch);
    else if (patch.op === 'repair_text' && !enforceSafetyLimits) repairTextById.set(patch.id, patch);
    else if (patch.op === 'merge') mergeIds.add(patch.id);
    else if (patch.op === 'drop') {
      dropById.set(patch.id, patch.reason ?? 'Ruido de maquetación o conversión');
    } else if (patch.op === 'recommend_drop') {
      recommendById.set(patch.id, patch.reason);
    } else if (patch.op === 'split') {
      splitById.set(patch.id, patch);
    } else if (patch.op === 'flag_corrupt') {
      flagCorruptById.set(patch.id, patch.reason);
    }
  }

  let reclassified = 0;
  let merged = 0;
  let dropped = 0;
  const clutter: AiClutterItem[] = [];
  const corruptFlags: { id: string; page: number; reason: string }[] = [];
  const maxDrops = Math.max(1, Math.floor(document.chunks.length * MAX_DROP_RATIO));

  const nextChunks: ReadingChunk[] = [];
  const src = document.chunks;

  for (let i = 0; i < src.length; i += 1) {
    const current = src[i];

    const dropReason = dropById.get(current.id);
    const canDrop =
      dropReason !== undefined &&
      (!enforceSafetyLimits ||
        (current.text.length <= MAX_DROPPABLE_TEXT_LENGTH && dropped < maxDrops));
    if (canDrop) {
      dropped += 1;
      clutter.push({
        id: current.id,
        page: current.page,
        text: current.text.slice(0, 160),
        reason: dropReason,
        action: 'dropped',
      });
      continue;
    }

    const recommendReason = recommendById.get(current.id);
    if (recommendReason !== undefined && current.text.length <= MAX_DROPPABLE_TEXT_LENGTH) {
      clutter.push({
        id: current.id,
        page: current.page,
        text: current.text.slice(0, 160),
        reason: recommendReason,
        action: 'recommended',
      });
    }

    let working: ReadingChunk = { ...current };
    const reclass = reclassifyById.get(working.id);
    if (reclass) {
      const changed =
        working.type !== reclass.type ||
        (reclass.level !== undefined && working.level !== reclass.level) ||
        (reclass.align !== undefined && working.align !== reclass.align);
      if (changed) {
        working.type = reclass.type;
        if (reclass.type === 'heading') {
          working.level = reclass.level ?? working.level ?? 2;
        } else {
          delete working.level;
        }
        if (reclass.align) {
          working.align = reclass.align;
        }
        reclassified += 1;
      }
    }

    const diagramPatch = setDiagramById.get(working.id);
    if (diagramPatch) {
      working.type = 'diagram';
      working.text = JSON.stringify(diagramPatch.diagram);
      delete working.level;
      delete working.runs;
      reclassified += 1;
    }

    const tablePatch = setTableById.get(working.id);
    if (tablePatch) {
      working.type = 'table';
      if (tablePatch.headers && tablePatch.headers.length > 0) {
        working.headers = tablePatch.headers;
      } else {
        delete working.headers;
      }
      working.rows = tablePatch.rows;
      working.text = [
        ...(tablePatch.headers && tablePatch.headers.length > 0 ? [tablePatch.headers] : []),
        ...tablePatch.rows,
      ]
        .map((r) => r.join('\t'))
        .join('\n');
      delete working.level;
      delete working.runs;
      reclassified += 1;
    }

    const repairPatch = repairTextById.get(working.id);
    if (
      repairPatch &&
      working.type !== 'diagram' &&
      working.type !== 'table' &&
      working.type !== 'list'
    ) {
      const origNonSpace = working.text.replace(/\s+/g, '').length;
      const nextNonSpace = repairPatch.text.replace(/\s+/g, '').length;
      if (nextNonSpace >= Math.floor(origNonSpace * 0.45)) {
        working.text = repairPatch.text;
        delete working.runs;
        reclassified += 1;
      }
    }

    const flagReason = flagCorruptById.get(current.id);
    if (flagReason !== undefined) {
      corruptFlags.push({ id: current.id, page: current.page, reason: flagReason });
    }

    if (mergeIds.has(working.id) && i + 1 < src.length) {
      const follower = src[i + 1];
      if (!dropById.has(follower.id)) {
        working = mergeTwoChunks(working, follower);
        merged += 1;
        i += 1;
      }
    }

    const splitPatch = splitById.get(working.id);
    if (splitPatch && splitPatch.splitAfterIndex < working.text.length - 1) {
      const headText = working.text.slice(0, splitPatch.splitAfterIndex).trimEnd();
      const tailText = working.text.slice(splitPatch.splitAfterIndex).trimStart();
      if (headText && tailText) {
        nextChunks.push({ ...working, text: headText, runs: undefined });
        nextChunks.push({
          ...working,
          id: `${working.id}.s1`,
          type: splitPatch.nextType ?? working.type,
          text: tailText,
          runs: undefined,
        });
        reclassified += 1;
        continue;
      }
    }

    nextChunks.push(working);
  }

  const applied = reclassified + merged + dropped > 0;
  const summary = {
    applied,
    model,
    reclassified,
    merged,
    dropped,
    ...(clutter.length > 0 ? { clutter } : {}),
    ...(corruptFlags.length > 0 ? { corruptFlags } : {}),
  };
  if (!applied && clutter.length === 0 && corruptFlags.length === 0) {
    return { document, summary };
  }

  return {
    document: {
      ...document,
      refinedByAi: applied,
      aiRefinement: summary,
      chunks: nextChunks,
    },
    summary,
  };
}

function mergeTwoChunks(first: ReadingChunk, second: ReadingChunk): ReadingChunk {
  const joinedText = `${first.text.trimEnd()} ${second.text.trimStart()}`.trim();
  const mergedRuns =
    first.runs && second.runs
      ? [...first.runs, { text: ' ' }, ...second.runs]
      : undefined;
  return {
    ...first,
    text: joinedText,
    ...(mergedRuns ? { runs: mergedRuns } : {}),
  };
}

function extractMessageContent(payload: unknown): string | null {
  if (typeof payload !== 'object' || payload === null) return null;
  const choices = (payload as { choices?: unknown }).choices;
  if (!Array.isArray(choices) || choices.length === 0) return null;
  const content = (choices[0] as { message?: { content?: unknown } } | null)?.message?.content;
  return typeof content === 'string' && content.trim().length > 0 ? content : null;
}

function parseJsonObject(content: string): Record<string, unknown> | null {
  const unfenced = content.replace(/```(?:json)?/gi, '').trim();
  const start = unfenced.indexOf('{');
  const end = unfenced.lastIndexOf('}');
  if (start < 0 || end <= start) return null;

  try {
    const parsed: unknown = JSON.parse(unfenced.slice(start, end + 1));
    return typeof parsed === 'object' && parsed !== null
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}
