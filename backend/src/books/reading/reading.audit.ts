import type { FormatReportReason } from '../entities/format-report.entity.js';
import type { BookReadingDocument, ReadingChunk } from './reading.types.js';

export const AUDIT_RULESET_VERSION = 'v2';
export const MAX_AUDIT_ISSUES_PER_BOOK = 50;

export type AuditRuleId =
  | 'empty_document'
  | 'empty_page_gap'
  | 'replacement_or_pua_chars'
  | 'mojibake_sequence'
  | 'hyphen_line_break'
  | 'split_code_block'
  | 'overlong_heading'
  | 'repeated_running_header'
  | 'unmerged_cross_page_sentence'
  | 'missing_diagram'
  | 'flattened_table'
  | 'detached_subscripts';

export interface ReadingAuditIssue {
  chunkId: string;
  page: number;
  reason: FormatReportReason;
  rule: AuditRuleId;
  excerpt: string;
  description: string;
}

const MOJIBAKE_RE =
  /(?:Ã[\u0080-\u00BF¡¢£¤¥¦§¨©ª«¬­®¯°±²³´µ¶·¸¹º»¼½¾¿]|Â[\u0080-\u00BF¡¢£¤¥¦§¨©ª«¬­®¯°±²³´µ¶·¸¹º»¼½¾¿]|â€[œ\u009D™˜¢¦€]|ï¿½)/;

const HYPHEN_SPLIT_RE = /\p{L}{2,}-\s+\p{Ll}{2,}/u;
const PAIRED_DASH_CLAUSE_RE =
  /(?:^|[\s"«“'([])-[^-\n]{1,180}-(?=\s|[,.;:!?»”"')\]\n]|$)/gu;
const SENTENCE_END_RE = /[.!?…:»"')\]}]\s*$/;
const LOWERCASE_START_RE = /^\p{Ll}/u;
const FIGURE_CAPTION_RE = /^(?:Fig\.|Figura|Figure|Diagrama|Esquema)\s+\d+/i;
const FIGURE_NEGATIVE_RE =
  /(?:captura de pantalla|screenshot|\bwindow\b|\bdialog\b|\bgnome\b|\bprofiling\b|\bplot\b|\bgraph\b|\bchart\b|as a function of)/i;
const FLATTENED_TABLE_HEADER_RE =
  /^[A-ZÁÉÍÓÚÜÑ][A-ZÁÉÍÓÚÜÑ0-9_]{2,}(?:\s+[a-záéíóúüñ_][a-záéíóúüñ0-9_]*){2,}/;
const DETACHED_SUBSCRIPT_RE =
  /(?:[)}\]]\s+(?:[0-9ijnm]\s+){2,}[0-9ijnm]\b|\(\s*[A-Z]\s*:\s*[A-Z]\s*\).*?\b[12]\s+[12]\b)/;

function isFlattenedTablePara(text: string): boolean {
  if (!FLATTENED_TABLE_HEADER_RE.test(text)) return false;
  const tokens = text.trim().split(/\s+/);
  if (tokens.length < 12) return false;
  const numericOrCodeTokens = tokens.filter((t) =>
    /^(?:\d+(?:[.,/]\d+)*|[A-Z0-9]{3,}\d+)$/.test(t),
  ).length;
  return numericOrCodeTokens >= 4;
}

function hasHyphenLineBreak(text: string): boolean {
  const withoutDialogueDashes = text.replace(PAIRED_DASH_CLAUSE_RE, ' ');
  return HYPHEN_SPLIT_RE.test(withoutDialogueDashes);
}

function hasReplacementOrPua(text: string): boolean {
  for (const ch of text) {
    const code = ch.codePointAt(0) ?? 0;
    if (
      code === 0xfffd ||
      code === 0xfffe ||
      code === 0xffff ||
      (code >= 0xe000 && code <= 0xf8ff) ||
      code >= 0xf0000
    ) {
      return true;
    }
  }
  return false;
}

function makeExcerpt(text: string): string {
  return text.trim().replace(/\s+/g, ' ').slice(0, 380);
}

/**
 * Runs deterministic structural, legibility, and layout invariant checks over
 * an extracted `BookReadingDocument` and returns up to `MAX_AUDIT_ISSUES_PER_BOOK`
 * actionable issues ready to batch into `book_format_reports`.
 */
export function auditReadingDocument(doc: BookReadingDocument): ReadingAuditIssue[] {
  const issues: ReadingAuditIssue[] = [];
  const push = (issue: ReadingAuditIssue): boolean => {
    if (issues.length >= MAX_AUDIT_ISSUES_PER_BOOK) return false;
    issues.push(issue);
    return issues.length < MAX_AUDIT_ISSUES_PER_BOOK;
  };

  if (doc.ocrPending || doc.chunks.length === 0) {
    push({
      chunkId: 'audit-empty',
      page: 1,
      reason: 'missing_content',
      rule: 'empty_document',
      excerpt: '',
      description: doc.ocrPending
        ? 'El libro figura con OCR pendiente y no tiene texto extraído.'
        : 'El documento extraído no contiene bloques de lectura.',
    });
    return issues;
  }

  // Track repeated headings across distinct pages (likely running headers/footers).
  const headingPages = new Map<string, { pages: Set<number>; firstChunk: ReadingChunk }>();
  const pagesWithContent = new Set<number>();

  for (let i = 0; i < doc.chunks.length; i += 1) {
    const chunk = doc.chunks[i];
    const prev = i > 0 ? doc.chunks[i - 1] : null;
    const text = chunk.text ?? '';
    pagesWithContent.add(chunk.page);

    if (hasReplacementOrPua(text)) {
      if (
        !push({
          chunkId: chunk.id,
          page: chunk.page,
          reason: 'ocr_noise',
          rule: 'replacement_or_pua_chars',
          excerpt: makeExcerpt(text),
          description: 'Bloque con caracteres corruptos o símbolos PUA (posible fuente/ToUnicode dañada).',
        })
      ) {
        return issues;
      }
    } else if (MOJIBAKE_RE.test(text)) {
      if (
        !push({
          chunkId: chunk.id,
          page: chunk.page,
          reason: 'ocr_noise',
          rule: 'mojibake_sequence',
          excerpt: makeExcerpt(text),
          description: 'Bloque con secuencias de codificación corrupta (mojibake UTF-8/Latin-1).',
        })
      ) {
        return issues;
      }
    } else if (chunk.type !== 'code' && hasHyphenLineBreak(text)) {
      if (
        !push({
          chunkId: chunk.id,
          page: chunk.page,
          reason: 'ocr_noise',
          rule: 'hyphen_line_break',
          excerpt: makeExcerpt(text),
          description: 'Palabras partidas con guion sin unir tras salto de línea.',
        })
      ) {
        return issues;
      }
    }

    if (chunk.type === 'heading') {
      const trimmed = text.trim();
      if (trimmed.length > 180) {
        if (
          !push({
            chunkId: chunk.id,
            page: chunk.page,
            reason: 'bad_heading',
            rule: 'overlong_heading',
            excerpt: makeExcerpt(trimmed),
            description: `Título sospechosamente largo (${trimmed.length} caracteres; posible párrafo clasificado como heading).`,
          })
        ) {
          return issues;
        }
      }
      const normalized = trimmed.toLowerCase().replace(/\s+/g, ' ');
      if (normalized.length >= 4 && normalized.length <= 100) {
        const entry = headingPages.get(normalized) ?? {
          pages: new Set<number>(),
          firstChunk: chunk,
        };
        entry.pages.add(chunk.page);
        headingPages.set(normalized, entry);
      }
    }

    if (
      prev &&
      prev.type === 'code' &&
      chunk.type === 'code' &&
      chunk.page > prev.page
    ) {
      if (
        !push({
          chunkId: prev.id,
          page: prev.page,
          reason: 'split_code',
          rule: 'split_code_block',
          excerpt: makeExcerpt(prev.text),
          description: `Bloque de código partido entre las páginas ${prev.page} y ${chunk.page}.`,
        })
      ) {
        return issues;
      }
    }

    if (
      prev &&
      prev.type === 'para' &&
      chunk.type === 'para' &&
      chunk.page > prev.page &&
      prev.text.trim().length >= 30 &&
      !SENTENCE_END_RE.test(prev.text) &&
      LOWERCASE_START_RE.test(text.trim())
    ) {
      if (
        !push({
          chunkId: prev.id,
          page: prev.page,
          reason: 'broken_layout',
          rule: 'unmerged_cross_page_sentence',
          excerpt: makeExcerpt(`${prev.text.slice(-160)} … ${text.slice(0, 160)}`),
          description: `Párrafo cortado entre las páginas ${prev.page} y ${chunk.page} sin unir.`,
        })
      ) {
        return issues;
      }
    }

    if (
      (chunk.type === 'caption' || (chunk.type === 'para' && text.trim().length <= 240)) &&
      FIGURE_CAPTION_RE.test(text.trim()) &&
      !FIGURE_NEGATIVE_RE.test(text)
    ) {
      if (
        !push({
          chunkId: chunk.id,
          page: chunk.page,
          reason: 'missing_content',
          rule: 'missing_diagram',
          excerpt: makeExcerpt(text),
          description: 'Posible diagrama o figura sin convertir a diagrama interactivo.',
        })
      ) {
        return issues;
      }
    }

    if (chunk.type === 'para' && isFlattenedTablePara(text)) {
      if (
        !push({
          chunkId: chunk.id,
          page: chunk.page,
          reason: 'broken_layout',
          rule: 'flattened_table',
          excerpt: makeExcerpt(text),
          description: 'Tabla relacional o de datos aplastada en párrafo plano.',
        })
      ) {
        return issues;
      }
    }

    if (chunk.type === 'para' && DETACHED_SUBSCRIPT_RE.test(text)) {
      if (
        !push({
          chunkId: chunk.id,
          page: chunk.page,
          reason: 'ocr_noise',
          rule: 'detached_subscripts',
          excerpt: makeExcerpt(text),
          description: 'Subíndices matemáticos desplazados fuera de su símbolo base.',
        })
      ) {
        return issues;
      }
    }
  }

  for (const [, entry] of headingPages) {
    if (entry.pages.size >= 3) {
      if (
        !push({
          chunkId: entry.firstChunk.id,
          page: entry.firstChunk.page,
          reason: 'bad_heading',
          rule: 'repeated_running_header',
          excerpt: makeExcerpt(entry.firstChunk.text),
          description: `Encabezado repetido en ${entry.pages.size} páginas distintas (probable running header).`,
        })
      ) {
        return issues;
      }
    }
  }

  if (doc.pdfPages >= 5 && pagesWithContent.size > 0) {
    const sortedPages = [...pagesWithContent].sort((a, b) => a - b);
    const firstPage = sortedPages[0];
    const lastPage = sortedPages[sortedPages.length - 1];
    let emptyGapsReported = 0;
    for (let p = firstPage + 1; p < lastPage; p += 1) {
      if (!pagesWithContent.has(p)) {
        emptyGapsReported += 1;
        if (emptyGapsReported <= 2) {
          if (
            !push({
              chunkId: `audit-page-${p}`,
              page: p,
              reason: 'missing_content',
              rule: 'empty_page_gap',
              excerpt: '',
              description: `La página ${p} quedó sin contenido extraído entre páginas con texto.`,
            })
          ) {
            return issues;
          }
        }
      }
    }
  }

  return issues;
}

export interface ReadingOutlier {
  chunkId: string;
  page: number;
  score: number;
  signals: string[];
  excerpt: string;
}

export interface ReadingQualitySummary {
  auditVersion: string;
  qualityScore: number;
  defectDensity: number;
  issueCount: number;
  byRuleId: Record<string, number>;
  outliers: ReadingOutlier[];
  issues: ReadingAuditIssue[];
}

const RULE_WEIGHT: Record<AuditRuleId, number> = {
  empty_document: 100,
  replacement_or_pua_chars: 3,
  mojibake_sequence: 3,
  flattened_table: 2,
  detached_subscripts: 2,
  split_code_block: 2,
  empty_page_gap: 2,
  hyphen_line_break: 1.5,
  unmerged_cross_page_sentence: 1.5,
  overlong_heading: 1.5,
  repeated_running_header: 1.5,
  missing_diagram: 1,
};

const DANGLING_ENDING_RE =
  /(?:[,(;:]\s*$|\b(?:de|del|la|el|los|las|un|una|en|con|por|para|que|y)\s*$)/i;

function nonLetterRatio(text: string): number {
  const compact = text.replace(/\s+/g, '');
  if (!compact) return 0;
  const letters = (compact.match(/\p{L}/gu) ?? []).length;
  return 1 - letters / compact.length;
}

export function summarizeReadingQuality(doc: BookReadingDocument): ReadingQualitySummary {
  const issues = auditReadingDocument(doc);
  const byRuleId: Record<string, number> = {};
  let weightedSum = 0;

  for (const issue of issues) {
    byRuleId[issue.rule] = (byRuleId[issue.rule] ?? 0) + 1;
    weightedSum += RULE_WEIGHT[issue.rule] ?? 1;
  }

  const chunkCount = doc.chunks.length;
  const qualityScore =
    chunkCount === 0 || doc.ocrPending
      ? 0
      : Number(
          Math.max(0, 100 - Math.min(100, (weightedSum / Math.max(chunkCount, 20)) * 100)).toFixed(1),
        );
  const defectDensity =
    chunkCount === 0 ? 0 : Number(((issues.length / chunkCount) * 1000).toFixed(2));

  const flaggedIds = new Set(issues.map((i) => i.chunkId));
  const paraRatios = doc.chunks
    .filter((c) => c.type === 'para' && c.text.trim().length >= 25)
    .map((c) => nonLetterRatio(c.text))
    .sort((a, b) => a - b);
  const medianRatio = paraRatios.length > 0 ? paraRatios[Math.floor(paraRatios.length / 2)] : 0.15;

  const outliers: ReadingOutlier[] = [];
  for (let i = 0; i < doc.chunks.length; i += 1) {
    const chunk = doc.chunks[i];
    if (chunk.type !== 'para' || flaggedIds.has(chunk.id)) continue;
    const text = chunk.text.trim();
    if (!text) continue;

    const signals: string[] = [];
    let score = 0;

    if (text.length >= 25) {
      const ratio = nonLetterRatio(text);
      if (ratio >= Math.max(0.38, medianRatio + 0.22)) {
        signals.push('entropy_spike');
        score += 45;
      }
    }

    const next = doc.chunks[i + 1];
    if (
      text.length >= 16 &&
      DANGLING_ENDING_RE.test(text) &&
      (!next || next.type !== 'para' || next.page !== chunk.page)
    ) {
      signals.push('dangling_ending');
      score += 30;
    }

    if (
      text.length <= 45 &&
      doc.chunks[i - 1]?.type === 'para' &&
      doc.chunks[i - 1].text.trim().length <= 45 &&
      next?.type === 'para' &&
      next.text.trim().length <= 45
    ) {
      signals.push('short_burst');
      score += 20;
    }

    if (score > 0) {
      outliers.push({
        chunkId: chunk.id,
        page: chunk.page,
        score,
        signals,
        excerpt: makeExcerpt(text),
      });
    }
  }

  outliers.sort((a, b) => b.score - a.score || a.page - b.page);

  return {
    auditVersion: AUDIT_RULESET_VERSION,
    qualityScore,
    defectDensity,
    issueCount: issues.length,
    byRuleId,
    outliers: outliers.slice(0, 10),
    issues,
  };
}
