import type { FormatReportReason } from '../entities/format-report.entity.js';
import type { BookReadingDocument, ReadingChunk } from './reading.types.js';

export const MAX_AUDIT_ISSUES_PER_BOOK = 15;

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
const SENTENCE_END_RE = /[.!?…:»"')\]]\s*$/;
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
