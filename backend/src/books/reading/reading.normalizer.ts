import type { BookReadingDocument, ReadingChunk, ReadingZone } from './reading.types.js';
import { READING_EXTRACTOR_VERSION } from './reading.types.js';
import {
  CREDIT_ROLE_RE,
  EDITION_LINE_RE,
  FRONTMATTER_LEGAL_RE,
  PRINT_RUN_RE,
  TOC_HEADING_RE,
  isCorruptStrippedGlyphText,
  isExtractionNoiseText,
  isOcrNoiseArtifact,
  isValidRomanHeading,
  stripInlineArtifacts,
} from './reading.noise.js';

const TOC_COLUMN_HEADER_RE = /^(?:p[aá]ginas?|p[aá]g\.?)$/i;
const KEY_VALUE_META_LABEL_RE = /(?:^[A-ZÁÉÍÓÚÜÑ]{1,2}\s*:|:$)/;
const BACKMATTER_HEADING_RE =
  /^(?:colof[oó]n|[ií]ndice\s+(?:onom[aá]stico|anal[ií]tico|alfab[eé]tico)|acab[oó]se\s+de\s+imprimir|notas\s+finales)\b/i;
const BODY_CHAPTER_HEADING_RE =
  /^(?:cap[ií]tulo|parte|(?:primera|segunda|tercera|cuarta|quinta|sexta|s[eé]ptima|octava|novena|d[eé]cima)\s+parte|libro|secci[oó]n|pr[oó]logo|prefacio|introducci[oó]n|ep[ií]logo|(?:\d{1,2}|[IVXLCDM]{1,6})\s*·\s*\S)/i;
const INSTITUTION_HEADING_RE =
  /^universi(?:dad|ty|teit|t[àa]t|d[áa]d)\s+[A-ZÁÉÍÓÚÜÑ]/i;
const FRONTMATTER_CREDIT_RE =
  /^(?:pr[oó]logo\s+y\s+edici[oó]n|traducci[oó]n|posfacio|primera\s+edici[oó]n|dise[ñn]o\s+de|fondo\s+editorial|cr[eé]ditos\s+editoriales)\b/i;
const FRONTMATTER_HISTORICAL_PARATEXT_RE =
  /(?:casa\s+editora|dep[oó]sito\s+general|librer[ií]a\s+[«"']|imprenta\s+de\b|ejemplares\b|precedida\s+de\b|adornada\s+con\b|retrato\s+del\s+autor|desde\s+\d{4}\s+hasta\s+\d{4}|(?:primera|segunda|tercera|cuarta|quinta|sexta|s[eé]ptima|octava|novena|d[eé]cima(?:\s+quinta)?)\s+edici[oó]n|^\d{4}$)/i;

function stripFrontmatterIconPrefix(text: string, page: number): string {
  if (page > 6) return text;
  return text.replace(/^(?:[a-z]\s+){1,4}(?=[A-ZÁÉÍÓÚÜÑ][a-záéíóúüñ]+\s)/, '').trim();
}

const LIGATURE_MAP: Record<string, string> = {
  '\uFB00': 'ff',
  '\uFB01': 'fi',
  '\uFB02': 'fl',
  '\uFB03': 'ffi',
  '\uFB04': 'ffl',
};

function normalizeLigatures(text: string): string {
  return text.replace(/[\uFB00-\uFB04]/g, (ch) => LIGATURE_MAP[ch] ?? ch);
}

const PAIRED_DASH_CLAUSE_RE =
  /(?:^|[\s"«“'([])-[^-\n]{1,180}-(?=\s|[,.;:!?»”"')\]\n]|$)/gu;

function dehyphenateProse(text: string): string {
  const placeholders: string[] = [];
  const masked = text.replace(PAIRED_DASH_CLAUSE_RE, (match) => {
    const token = `\uE000DASH${placeholders.length}\uE001`;
    placeholders.push(match);
    return token;
  });
  const fixed = masked.replace(/(\p{L}{2,})-[ \t]*(?:\n[ \t]*|[ \t]+)(\p{Ll}{2,})/gu, '$1$2');
  return fixed.replace(/\uE000DASH(\d+)\uE001/g, (_, idx) => placeholders[Number(idx)] ?? '');
}

function dedupeHyperrefPage(rawPage: string): string {
  if (/^\d{4,6}$/.test(rawPage)) {
    for (const splitAt of [2, 3]) {
      if (rawPage.length <= splitAt) continue;
      const a = rawPage.slice(0, splitAt);
      const b = rawPage.slice(splitAt);
      const na = Number(a);
      const nb = Number(b);
      if (
        (b.length >= 2 && nb >= na && nb - na <= 2) ||
        (a.length === 3 && b.length === 2 && nb === (na % 100) + 1)
      ) {
        return a;
      }
    }
  }
  return rawPage;
}

function parseSpacedDotToc(text: string): string | null {
  const flat = text.replace(/\s+/g, ' ').trim();
  const entryRe = /(.+?)\s+(?:\.\s*){4,}(\d{1,6})(?=\s|$)/g;
  const matches = [...flat.matchAll(entryRe)];
  if (matches.length < 2) return null;
  const lines = matches
    .map((m) => `${m[1].trim()}\t${dedupeHyperrefPage(m[2])}`)
    .filter((l) => !l.startsWith('\t'));
  return lines.length >= 2 ? lines.join('\n') : null;
}

function detectArrowMappingList(text: string): string[] | null {
  const flat = text.replace(/\s+/g, ' ').trim();
  const clauseRe =
    /[A-Za-zÁÉÍÓÚÜÑáéíóúüñ0-9_]+\s+[A-ZÁÉÍÓÚÜÑ0-9_]+\s*(?:−→|->|→)\s*[A-ZÁÉÍÓÚÜÑ0-9_]+\s*:\s*[^.]+(?:\.|$)/g;
  const matches = flat.match(clauseRe);
  if (!matches || matches.length < 3) return null;
  return matches.map((m) => m.trim());
}

const STANDALONE_LOWER_ROMAN_FOLIO_RE = /^(?:i{1,3}|iv|vi{0,3}|ix|xi{0,3}|xiv|xv)$/;

function isFakeKeyValueToc(text: string): boolean {
  const lines = text
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);
  if (lines.length === 0) return false;
  let metaLikeCount = 0;
  for (const line of lines) {
    const parts = line.split(/\t+|[ ]{2,}/);
    if (parts.length < 2) continue;
    const label = parts.slice(0, -1).join(' ').trim();
    const token = parts[parts.length - 1].trim();
    if (
      KEY_VALUE_META_LABEL_RE.test(label) ||
      (/^[CDLM]$/.test(token) && label.length <= 4) ||
      (/^\d{4}$/.test(token) && Number(token) >= 1500 && Number(token) <= 2100 && label.length <= 16)
    ) {
      metaLikeCount += 1;
    }
  }
  return metaLikeCount > 0 && metaLikeCount >= Math.ceil(lines.length * 0.5);
}

function parseInlineChapterToc(text: string): string | null {
  const flat = text.replace(/\s+/g, ' ').trim();
  const entryRe =
    /((?:DEDICATORIA|PR[ÓO]LOGO|EP[ÍI]LOGO|CAP[IÍ]TULO|PARTE)\b[^]*?)\s+(\d{1,4})(?=\s+(?:DEDICATORIA|PR[ÓO]LOGO|EP[ÍI]LOGO|CAP[IÍ]TULO|PARTE)\b|\s*$)/gi;
  const matches = [...flat.matchAll(entryRe)];
  if (matches.length < 2) return null;
  const lines: string[] = [];
  for (const m of matches) {
    const label = m[1].replace(/[.\s]+$/, '').trim();
    const page = Number(m[2]);
    if (!label || !Number.isFinite(page) || page < 1 || page > 5000) return null;
    lines.push(`${label}\t${page}`);
  }
  return lines.join('\n');
}

function parseMultiPageFirstToc(text: string): string | null {
  const flat = text.replace(/\s+/g, ' ').trim();
  const re =
    /(?:^|\s)(\d{1,4})\s+([A-ZÁÉÍÓÚÜÑ¿¡«"][^\d]{1,80}?)(?=\s+\d{1,4}\s+[A-ZÁÉÍÓÚÜÑ¿¡«"]|\s*$)/g;
  const matches = [...flat.matchAll(re)];
  if (matches.length < 2) return null;
  return matches.map((m) => `${m[2].trim()}\t${m[1]}`).join('\n');
}

function isFrontmatterMetaHeading(text: string, page: number): boolean {
  if (page > 10) return false;
  if (INSTITUTION_HEADING_RE.test(text)) return true;
  if (PRINT_RUN_RE.test(text) || EDITION_LINE_RE.test(text) || CREDIT_ROLE_RE.test(text)) {
    return true;
  }
  if (FRONTMATTER_LEGAL_RE.test(text) || FRONTMATTER_CREDIT_RE.test(text)) return true;
  if (FRONTMATTER_HISTORICAL_PARATEXT_RE.test(text)) return true;
  return false;
}

function mergeDropcapSeams(chunks: ReadingChunk[]): ReadingChunk[] {
  const merged: ReadingChunk[] = [];
  for (let i = 0; i < chunks.length; i += 1) {
    const cur = chunks[i];
    const next = chunks[i + 1];
    const curText = cur.text.trim();
    if (
      next &&
      (cur.type === 'para' || cur.type === 'heading') &&
      /^[A-ZÁÉÍÓÚÜÑ]$/.test(curText) &&
      next.type === 'para' &&
      next.page === cur.page &&
      /^[a-záéíóúüñ]/.test(next.text.trimStart())
    ) {
      merged.push({
        ...next,
        text: `${curText}${next.text.trimStart()}`,
        runs: undefined,
      });
      i += 1;
      continue;
    }
    merged.push(cur);
  }
  return merged;
}

/**
 * Pure, idempotent, zone-aware normalizer for `BookReadingDocument`:
 * enforces `frontmatter` -> `toc` -> `body` -> `backmatter` invariants so
 * Web, Desktop, and Mobile receive identical canonical chunks before `IGB1`.
 */
const DUP_GLYPH_SIGNAL_RE =
  /,,|([A-Za-zÁÉÍÓÚÜÑáéíóúüñ])\1\1|(?:^|[\s"«“'([])(?:([A-DF-KM-Za-df-km-z])\2|LL[a-záéíóúüñ])|[A-Za-zÁÉÍÓÚÜÑáéíóúüñ](?:aa|bb|cc|dd|gg|hh|ii|jj|kk|mm|nn|pp|qq|rr|tt|uu|vv|ww|xx|yy)(?=$|[\s,.;:!?»”"')\]])/gu;

const SPANISH_DOUBLE_WHITELIST_RE =
  /cooper|coord|leer|creer|posee|provee|innov|inneg|inneces|innum|connot|perenn|solenn|bienn|alcoh|reemplaz|preexist|sobreest|microorg|antiinf|semiaut/i;

const SPANISH_CC_WORDS_RE =
  /(?:^|re|inter|trans|extr|abstr|satisf|fr|tr|atr|distr|red|co|pro|in)acci[oó]n|(?:dir|col|sel|prot|iny|proy|corr|insp|perf|el|l|s|f|obj|subj|def|ef|af|inf|con|det)ecci[oó]n|(?:d|f|fr|ad|pred|contrad|restr|conv|ev|affl)icci[oó]n|(?:c|p)occi[oó]n|(?:constr|prod|red|trad|introd|ind|ded|cond|sed|reprod|destr|instr|obstr)ucci[oó]n|acced|acces|accid|occiden|ecc/i;

function hasDuplicateGlyphCorruption(chunks: readonly ReadingChunk[]): boolean {
  let sampledChars = 0;
  let signals = 0;
  for (const chunk of chunks) {
    if (chunk.type === 'code' || chunk.type === 'toc') continue;
    const text = chunk.text ?? '';
    if (!text) continue;
    sampledChars += text.length;
    const matches = text.match(DUP_GLYPH_SIGNAL_RE);
    if (matches) signals += matches.length;
    if (sampledChars >= 20_000) break;
  }
  if (sampledChars < 80) return false;
  return signals >= 3 && (signals * 1000) / sampledChars >= 3;
}

function repairDuplicateGlyphsInWord(word: string): string {
  // Collapse 3+ repeated letters first (preserve `cc` before e/i in Spanish words like `coleccción` -> `colección`).
  let w = word.replace(/([A-Za-zÁÉÍÓÚÜÑáéíóúüñ])\1{2,}/g, (_match, ch: string) => {
    const lower = ch.toLowerCase();
    if (lower === 'c' && SPANISH_CC_WORDS_RE.test(word.replace(/c{3,}/gi, `${ch}${ch}`))) {
      return `${ch}${ch}`;
    }
    return ch;
  });

  // Word-initial double (e.g. `ssistemas`, `ppor`, `dde`, `LLia`).
  // Preserve legitimate Spanish `ll` + vowel (`llegada`, `llave`) unless uppercase `LL` + lowercase (`LLia`).
  w = w.replace(
    /^([A-Za-zÁÉÍÓÚÜÑáéíóúüñ])\1(?=[A-Za-zÁÉÍÓÚÜÑáéíóúüñ])/u,
    (match, ch: string, offset: number, full: string) => {
      const rest = full.slice(offset + 2);
      if (
        ch.toLowerCase() === 'l' &&
        /^[aeiouáéíóú]/i.test(rest) &&
        !(ch === 'L' && /^[a-záéíóú]/.test(rest))
      ) {
        return match;
      }
      return ch;
    },
  );

  // Word-final double (e.g. `Unn`, `Laa`, `Ell`, `dee`, `mencionadoo`, `multimediaa`, `impresorass`).
  // Preserve `posee`, `lee`, `cree`, `provee`.
  w = w.replace(/([A-Za-zÁÉÍÓÚÜÑáéíóúüñ])\1$/u, (match, ch: string) => {
    if (ch.toLowerCase() === 'e' && /(?:pos|l|cr|prov)ee$/i.test(w)) {
      return match;
    }
    return ch;
  });

  // Internal doubles: collapse everything except legitimate Spanish `rr` (between vowels), `ll` (before vowel),
  // `cc` (in valid Spanish cc stems), and whitelisted `ee`/`oo`/`nn` stems.
  w = w.replace(
    /([A-Za-zÁÉÍÓÚÜÑáéíóúüñ])\1/gu,
    (match, ch: string, offset: number, full: string) => {
      const lower = ch.toLowerCase();
      const before = offset > 0 ? full[offset - 1] : '';
      const after = offset + 2 < full.length ? full[offset + 2] : '';

      if (lower === 'r' && /[aeiouáéíóú]/i.test(before) && /[aeiouáéíóú]/i.test(after)) {
        return match;
      }
      if (lower === 'l' && /[aeiouáéíóú]/i.test(after)) {
        return match;
      }
      if (lower === 'c' && /[eiéí]/i.test(after) && SPANISH_CC_WORDS_RE.test(full)) {
        return match;
      }
      if ((lower === 'e' || lower === 'o' || lower === 'n') && SPANISH_DOUBLE_WHITELIST_RE.test(full)) {
        return match;
      }
      return ch;
    },
  );

  return w;
}

function repairDuplicateGlyphsInText(text: string): string {
  let out = text
    .replace(/,{2,}/g, ',')
    .replace(/;{2,}/g, ';')
    .replace(/:{2,}/g, ':')
    // Detached trailing duplicate letter (e.g. `socket t (IP` -> `socket (IP`).
    .replace(/(\p{L}{3,})(\p{Ll}) \2(?=\s|[,.;:!?)\]]|$)/gu, '$1$2');

  out = out.replace(/\p{L}+/gu, (word) => repairDuplicateGlyphsInWord(word));
  return out;
}

function detectAlignedTabTable(rawText: string): string[][] | null {
  if (!rawText.includes('\t')) return null;
  const lines = rawText
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);
  if (lines.length < 3) return null;
  const rows = lines.map((line) =>
    line
      .split('\t')
      .map((cell) => cell.replace(/\s+/g, ' ').trim())
      .filter((cell) => cell.length > 0),
  );
  const firstCols = rows[0].length;
  if (firstCols < 2 || firstCols > 6) return null;
  if (!rows.every((r) => r.length === firstCols)) return null;
  return rows;
}

function detectBilingualGlossaryTable(text: string): string[][] | null {
  if (!text.includes('–') && !text.includes('—')) return null;
  // Match `term – translation` pairs separated by whitespace when multiple pairs appear in one block.
  const PAIR_RE = /([^\n–—]+?)\s+[–—]\s+([^\n–—]+?)(?=\s+[^\n–—\s][^\n–—]*?\s+[–—]\s+|$)/gu;
  const rows: string[][] = [];
  let match: RegExpExecArray | null;
  while ((match = PAIR_RE.exec(text)) !== null) {
    const left = match[1].trim();
    const right = match[2].trim();
    if (!left || !right || left.length > 60 || right.length > 60) continue;
    // Skip dialogue/inciso clauses with punctuation or > 5 words on either side
    if (/[«»"“”?!]/.test(left) || /[«»"“”?!]/.test(right)) continue;
    if (left.split(/\s+/).length > 5 || right.split(/\s+/).length > 6) continue;
    rows.push([left, right]);
  }
  return rows.length >= 3 ? rows : null;
}

export function normalizeReadingDocument(
  doc: BookReadingDocument,
  _bookMeta?: { title?: string; author?: string } | null,
): BookReadingDocument {
  const totalPages = Math.max(1, doc.pdfPages);
  const preMergedChunks = mergeDropcapSeams(doc.chunks);
  const duplicateGlyphCorrupted = hasDuplicateGlyphCorruption(preMergedChunks);
  const outChunks: ReadingChunk[] = [];
  let zone: ReadingZone = preMergedChunks[0] && preMergedChunks[0].page > 10 ? 'body' : 'frontmatter';
  let tocHeadingPage: number | null = null;
  const hasHighRomanSequence = preMergedChunks.some(
    (c) => c.type === 'heading' && /^(?:XL|XC)[IVX]*\.?$/.test(c.text.trim()),
  );

  for (const raw of preMergedChunks) {
    if (raw.type === 'diagram') {
      outChunks.push({ ...raw, zone: raw.zone ?? zone });
      continue;
    }

    let text =
      raw.type === 'code'
        ? raw.text.replace(/\r\n?/g, '\n').replace(/^\n+|\s+$/g, '')
        : raw.type === 'toc' ||
            raw.type === 'table' ||
            raw.type === 'list' ||
            raw.type === 'meta' ||
            raw.type === 'verse'
          ? raw.text.replace(/\r\n?/g, '\n').trim()
          : stripInlineArtifacts(raw.text);

    if (duplicateGlyphCorrupted && raw.type !== 'code') {
      text = repairDuplicateGlyphsInText(text);
    }

    if (raw.type !== 'code') {
      text = normalizeLigatures(text);
    }
    if (
      raw.type === 'para' ||
      raw.type === 'quote' ||
      raw.type === 'caption' ||
      raw.type === 'list'
    ) {
      text = dehyphenateProse(text);
    }

    if (raw.type === 'heading' || raw.type === 'para') {
      text = stripFrontmatterIconPrefix(text, raw.page);
    }

    if (!text) continue;
    if (
      raw.page <= 20 &&
      raw.type === 'para' &&
      STANDALONE_LOWER_ROMAN_FOLIO_RE.test(text)
    ) {
      continue;
    }
    const isContextualRomanLC =
      hasHighRomanSequence && raw.type === 'heading' && /^[LC]\.?$/.test(text);
    if (!isContextualRomanLC && isCorruptStrippedGlyphText(text, raw.type)) {
      continue;
    }
    if (
      raw.type !== 'code' &&
      raw.type !== 'toc' &&
      raw.type !== 'list' &&
      raw.type !== 'dialogue' &&
      text.length < 2 &&
      !(
        raw.type === 'heading' &&
        (isValidRomanHeading(text) || isContextualRomanLC || /^\d{1,3}$/.test(text))
      )
    ) {
      continue;
    }
    if (raw.type !== 'toc' && isExtractionNoiseText(text, raw.page, totalPages)) {
      continue;
    }
    if (raw.type !== 'toc' && isOcrNoiseArtifact(text, raw.type)) {
      continue;
    }
    if (zone === 'frontmatter' && raw.type === 'para' && /^[a-záéíóúüñ]{1,2}$/.test(text)) {
      continue;
    }

    let type = raw.type;
    let level = raw.level;
    let headers = raw.headers;
    let rows = raw.rows;
    let items = raw.items;

    if (type === 'para' && zone !== 'toc') {
      const tabRows = detectAlignedTabTable(raw.text);
      const glossaryRows = tabRows ?? detectBilingualGlossaryTable(text);
      if (glossaryRows) {
        type = 'table';
        headers = undefined;
        rows = glossaryRows;
        text = glossaryRows.map((r) => r.join('\t')).join('\n');
      } else {
        const arrowItems = detectArrowMappingList(text);
        if (arrowItems) {
          type = 'list';
          items = arrowItems;
          text = arrowItems.join('\n');
        }
      }
    }

    // 1. Zone transitions
    if (totalPages >= 10 && raw.page >= totalPages - 2 && BACKMATTER_HEADING_RE.test(text)) {
      zone = 'backmatter';
    } else if (TOC_HEADING_RE.test(text)) {
      zone = 'toc';
      tocHeadingPage = raw.page;
    } else if (type === 'toc' && !isFakeKeyValueToc(text)) {
      zone = 'toc';
    }

    // 2. Skip TOC column headers without breaking TOC zone
    if (zone === 'toc' && TOC_COLUMN_HEADER_RE.test(text)) {
      continue;
    }

    // 2b. On the exact page of an ÍNDICE heading, unnumbered TOC lines must stay inside `toc`
    // and never become fake duplicate chapter headings before the body begins.
    if (zone === 'toc' && tocHeadingPage !== null && raw.page === tocHeadingPage && !TOC_HEADING_RE.test(text)) {
      if (type === 'heading') {
        type = 'para';
        level = undefined;
      }
      text = text.replace(/\s*\.{2,}\s*$/, '').trim();
      if (!text) continue;
    }

    // 3. Convert fake key-value TOCs (e.g. `D R\tD\nP :\t1637`) into frontmatter meta
    if (type === 'toc' && isFakeKeyValueToc(text)) {
      type = 'meta';
      if (raw.page <= 10) zone = 'frontmatter';
    }

    // 4. Normalize inline chapter TOCs, spaced-dot TOCs, or multi-entry page-first TOCs
    if (type === 'para' && (zone === 'toc' || raw.page <= 20)) {
      const spacedToc = parseSpacedDotToc(text);
      const inlineToc = spacedToc ?? (zone === 'toc' || raw.page <= 10 ? parseInlineChapterToc(text) : null);
      if (inlineToc) {
        type = 'toc';
        text = inlineToc;
        zone = 'toc';
      } else if (zone === 'toc') {
        const pageFirstToc = parseMultiPageFirstToc(text);
        if (pageFirstToc) {
          type = 'toc';
          text = pageFirstToc;
        }
      }
    }

    // 5. Exit TOC zone when real body prose or chapter heading begins (on pages after TOC heading)
    if (
      zone === 'toc' &&
      type !== 'toc' &&
      !TOC_HEADING_RE.test(text) &&
      (tocHeadingPage === null || raw.page > tocHeadingPage)
    ) {
      if (
        (type === 'heading' && (BODY_CHAPTER_HEADING_RE.test(text) || isValidRomanHeading(text))) ||
        (type === 'para' && text.length >= 120) ||
        raw.page > 12
      ) {
        zone = 'body';
      }
    }

    // 6. Frontmatter invariants & transition to body
    if (zone === 'frontmatter') {
      if (type === 'code' && !/[={}();]/.test(text) && !/\b(?:import|def|from|const|let|var|return)\b/.test(text)) {
        type = 'meta';
      }
      const isShortOrCapsParatext =
        text.length <= 95 || (text.length <= 160 && !/[a-záéíóúüñ]{3,}/.test(text));
      if (
        (type === 'heading' && isFrontmatterMetaHeading(text, raw.page)) ||
        (type === 'para' && isShortOrCapsParatext && FRONTMATTER_HISTORICAL_PARATEXT_RE.test(text))
      ) {
        type = 'meta';
        level = undefined;
      } else if (
        (type === 'heading' && (BODY_CHAPTER_HEADING_RE.test(text) || isValidRomanHeading(text))) ||
        (type === 'para' &&
          text.length >= 110 &&
          /[a-záéíóúüñ]{3,}/.test(text) &&
          !FRONTMATTER_CREDIT_RE.test(text) &&
          !(isShortOrCapsParatext && FRONTMATTER_HISTORICAL_PARATEXT_RE.test(text))) ||
        raw.page > 10
      ) {
        zone = 'body';
      }
    }

    // 7. Heading sanity: shell/git `# ...` comments -> code; footnotes & long sentence-like headings -> para
    if (type === 'heading') {
      text = text.replace(/^[TI]{2}\s+(?=[A-ZÁÉÍÓÚÜÑ]{4,})/, '');
      if (/^FIN[*“”"'`´]+$/i.test(text)) {
        text = 'FIN';
      }
      if (
        /^#\s+[A-Za-z]/.test(text) &&
        (text.length > 55 ||
          /\b(?:commit|branch|changes|please|enter|modified|untracked|staged|git|bash|zsh|sudo|chmod|export|echo)\b/i.test(
            text,
          ))
      ) {
        type = 'code';
        level = undefined;
      } else if (
        /^\d{1,3}\s+(?:-\s+)?[A-ZÁÉÍÓÚÜÑa-záéíóúüñ“"«']/.test(text) &&
        !/^\d{1,2}\s*·\s*\S/.test(text)
      ) {
        type = 'para';
        level = undefined;
      } else if (text.length > 100 && (/[.,]$/.test(text) || /\.\s+[A-ZÁÉÍÓÚÜÑ]/.test(text))) {
        type = 'para';
        level = undefined;
      }
    }

    const prevOut = outChunks[outChunks.length - 1];
    if (
      zone === 'frontmatter' &&
      type === 'meta' &&
      prevOut &&
      prevOut.zone === 'frontmatter' &&
      prevOut.type === 'meta' &&
      prevOut.page === raw.page
    ) {
      prevOut.text = `${prevOut.text}\n${text}`;
      delete prevOut.runs;
      continue;
    }

    if (
      prevOut &&
      prevOut.type === 'code' &&
      type === 'code' &&
      (prevOut.page === raw.page || prevOut.page + 1 === raw.page)
    ) {
      prevOut.text =
        prevOut.page + 1 === raw.page ? `${prevOut.text}\n${text}` : `${prevOut.text}\n\n${text}`;
      delete prevOut.runs;
      continue;
    }

    if (
      prevOut &&
      (prevOut.type === 'para' || prevOut.type === 'quote' || prevOut.type === 'dialogue') &&
      type === 'para' &&
      prevOut.page + 1 === raw.page &&
      /[A-Za-zÁÉÍÓÚÜÑáéíóúüñ]{2,}-$/.test(prevOut.text) &&
      /^[a-záéíóúüñ]{2,}/.test(text)
    ) {
      prevOut.text = `${prevOut.text.slice(0, -1)}${text}`;
      delete prevOut.runs;
      continue;
    }

    if (
      prevOut &&
      prevOut.type === 'para' &&
      type === 'para' &&
      raw.page <= prevOut.page + 1 &&
      (prevOut.text.match(/\{/g)?.length ?? 0) > (prevOut.text.match(/\}/g)?.length ?? 0) &&
      /[,:(]\s*$/.test(prevOut.text) &&
      /\}\s*$/.test(text)
    ) {
      prevOut.text = `${prevOut.text} ${text}`;
      delete prevOut.runs;
      continue;
    }

    const nextChunk: ReadingChunk = {
      ...raw,
      type,
      text,
      zone,
      ...(headers !== undefined ? { headers } : {}),
      ...(rows !== undefined ? { rows } : {}),
      ...(items !== undefined ? { items } : {}),
      ...(duplicateGlyphCorrupted && (items ?? raw.items)
        ? { items: (items ?? raw.items)!.map((item) => repairDuplicateGlyphsInText(item)) }
        : {}),
      ...(text !== raw.text ? { runs: undefined } : {}),
    };
    if (headers === undefined) delete nextChunk.headers;
    if (rows === undefined) delete nextChunk.rows;
    if (
      (type === 'para' || type === 'quote') &&
      raw.runs &&
      raw.runs.length === 1 &&
      raw.runs[0].marks?.includes('code') &&
      text.length > 45 &&
      !/[={}();]/.test(text)
    ) {
      delete nextChunk.runs;
    }
    if (level !== undefined) nextChunk.level = level;
    else delete nextChunk.level;
    if (nextChunk.runs === undefined) delete nextChunk.runs;

    outChunks.push(nextChunk);
  }

  return {
    ...doc,
    extractorVersion: Math.max(doc.extractorVersion ?? 0, READING_EXTRACTOR_VERSION),
    chunks: outChunks,
  };
}
