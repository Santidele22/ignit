import { describe, expect, it } from 'vitest';
import {
  AUDIT_RULESET_VERSION,
  auditReadingDocument,
  MAX_AUDIT_ISSUES_PER_BOOK,
  summarizeReadingQuality,
} from './reading.audit.js';
import type { BookReadingDocument, ReadingChunk } from './reading.types.js';

function chunk(overrides: Partial<ReadingChunk> & { id: string }): ReadingChunk {
  return {
    type: 'para',
    page: 1,
    offset: 0,
    text: 'Texto normal de ejemplo.',
    mood: 'espera',
    cues: [],
    ...overrides,
  };
}

function doc(chunks: ReadingChunk[], overrides: Partial<BookReadingDocument> = {}): BookReadingDocument {
  return {
    bookId: '1',
    pdfPages: 10,
    ocrPending: false,
    extractorVersion: 7,
    chunks,
    ...overrides,
  };
}

describe('auditReadingDocument (Phase 2 deterministic auditor)', () => {
  it('flags empty or ocrPending documents as missing_content', () => {
    const emptyRes = auditReadingDocument(doc([], { ocrPending: true }));
    expect(emptyRes).toHaveLength(1);
    expect(emptyRes[0]).toMatchObject({
      chunkId: 'audit-empty',
      reason: 'missing_content',
      rule: 'empty_document',
    });
  });

  it('flags replacement/PUA chars, mojibake, and hyphen line breaks as ocr_noise', () => {
    const res = auditReadingDocument(
      doc([
        chunk({ id: 'c-1-1', page: 1, text: 'Palabra rota \uFFFD aquí.' }),
        chunk({ id: 'c-2-1', page: 2, text: 'Texto con Ã¡cido y mojibake.' }),
        chunk({ id: 'c-3-1', page: 3, text: 'Una pala- bra partida en el medio.' }),
      ]),
    );

    expect(res.map((i) => i.rule)).toEqual([
      'replacement_or_pua_chars',
      'mojibake_sequence',
      'hyphen_line_break',
    ]);
    expect(res.every((i) => i.reason === 'ocr_noise')).toBe(true);
  });

  it('flags split code blocks across pages and unmerged cross-page paragraphs', () => {
    const res = auditReadingDocument(
      doc([
        chunk({ id: 'c-1-1', page: 1, type: 'code', text: 'function a() {' }),
        chunk({ id: 'c-2-1', page: 2, type: 'code', text: '  return 1;\n}' }),
        chunk({
          id: 'c-3-1',
          page: 3,
          type: 'para',
          text: 'Este párrafo quedó cortado justo antes de terminar la',
        }),
        chunk({
          id: 'c-4-1',
          page: 4,
          type: 'para',
          text: 'oración en la página siguiente.',
        }),
      ]),
    );

    expect(res.map((i) => [i.reason, i.rule])).toEqual([
      ['split_code', 'split_code_block'],
      ['broken_layout', 'unmerged_cross_page_sentence'],
    ]);
  });

  it('flags overlong headings and repeated running headers', () => {
    const longTitle = 'A'.repeat(190);
    const res = auditReadingDocument(
      doc([
        chunk({ id: 'h-1', page: 1, type: 'heading', text: longTitle }),
        chunk({ id: 'h-2', page: 2, type: 'heading', text: 'Capítulo Repetido' }),
        chunk({ id: 'h-3', page: 3, type: 'heading', text: 'Capítulo Repetido' }),
        chunk({ id: 'h-4', page: 4, type: 'heading', text: 'Capítulo Repetido' }),
      ]),
    );

    expect(res.map((i) => i.rule)).toEqual([
      'overlong_heading',
      'repeated_running_header',
    ]);
  });

  it('flags mid-book empty page gaps and caps total issues per book', () => {
    const manyBroken = Array.from({ length: 60 }, (_, idx) =>
      chunk({ id: `c-${idx + 1}-1`, page: idx + 1, text: `Corrupt \uFFFD ${idx}` }),
    );
    const capped = auditReadingDocument(doc(manyBroken, { pdfPages: 65 }));
    expect(capped).toHaveLength(MAX_AUDIT_ISSUES_PER_BOOK);

    const gapRes = auditReadingDocument(
      doc(
        [
          chunk({ id: 'c-1-1', page: 1, text: 'Inicio limpio.' }),
          chunk({ id: 'c-4-1', page: 4, text: 'Página cuatro limpia.' }),
        ],
        { pdfPages: 6 },
      ),
    );
    expect(gapRes.some((i) => i.rule === 'empty_page_gap' && i.page === 2)).toBe(true);
  });

  it('does not flag Spanish dialogue or parenthetical dashes as hyphen_line_break', () => {
    const res = auditReadingDocument(
      doc([
        chunk({
          id: 'c-1-1',
          page: 1,
          text: '"Sin duda -dicen ellos- esta noche lo deben de haber alzado y llevado a alguna parte."',
        }),
        chunk({
          id: 'c-2-1',
          page: 2,
          text: 'Yo, como en otra tal no me hubiese visto -porque asido del collar, sí, había sido muchas veces-, callé.',
        }),
      ]),
    );

    expect(res).toEqual([]);
  });

  it('flags unconverted figure captions as missing_diagram while skipping converted diagrams and UI/plot captures', () => {
    const res = auditReadingDocument(
      doc([
        chunk({
          id: 'c-1-1',
          page: 1,
          type: 'caption',
          text: 'Fig. 13. Mecanismo de Comunicación por Socket',
        }),
        chunk({
          id: 'c-2-1',
          page: 2,
          type: 'para',
          text: 'Figure 3.1: Diagram of the address translation process.',
        }),
        chunk({
          id: 'c-3-1',
          page: 3,
          type: 'diagram',
          text: '{"kind":"flow","nodes":[{"id":"a","label":"A"},{"id":"b","label":"B"}],"edges":[{"from":"a","to":"b"}]}',
        }),
        chunk({
          id: 'c-4-1',
          page: 4,
          type: 'caption',
          text: 'Fig. 56. Captura de pantalla de Google Drive',
        }),
        chunk({
          id: 'c-5-1',
          page: 5,
          type: 'para',
          text: 'Figure 7.1: Average miss penalty as a function of array size and stride.',
        }),
      ]),
    );

    expect(res.map((i) => [i.chunkId, i.reason, i.rule])).toEqual([
      ['c-1-1', 'missing_content', 'missing_diagram'],
      ['c-2-1', 'missing_content', 'missing_diagram'],
    ]);
  });

  it('flags flattened relational tables and detached PDF subscripts on existing IGB1 books', () => {
    const res = auditReadingDocument(
      doc(
        [
          chunk({
            id: 'p0031.2174',
            page: 1,
            type: 'para',
            text: 'VENDEDORES codven nombre dirección codpostal codpue codjefe 5 Guillén Vilar, Natalia Sant Josep, 110 12597 53596 105 105 Poy Omella, Paloma Sanchis Tarazona, 103-1 12257 46332 155 Rubert Cano, Diego Benicarló Residencial, 154 12425 17859 5 455 Agost Tirado, Jorge Pasaje Peñagolosa, 21-19 12914 53596 5',
          }),
          chunk({
            id: 'p0026.1313',
            page: 2,
            type: 'para',
            text: '{(A : D ), (A : D ), . . . , (A : D )} 1 1 2 2 n n donde cada atributo A corresponde a un único dominio D.',
          }),
        ],
        { pdfPages: 2 },
      ),
    );

    expect(res.map((i) => [i.chunkId, i.reason, i.rule])).toEqual([
      ['p0031.2174', 'broken_layout', 'flattened_table'],
      ['p0026.1313', 'ocr_noise', 'detached_subscripts'],
    ]);
  });

  it('computes versioned qualityScore, defectDensity, and statistical outliers for unknown defects', () => {
    const cleanParas = Array.from({ length: 18 }, (_, i) =>
      chunk({
        id: `c-1-${i}`,
        page: 1,
        text: `Este es un párrafo normal y bien redactado número ${i + 1} sobre arquitectura de software.`,
      }),
    );
    const weirdProse = chunk({
      id: 'c-2-1',
      page: 2,
      text: '6643 1 6 0.51 20 6643 2 1 1.33 0 6643 3 2 13.22 0 6645 1 10 41.71 0 6645 2 6 3.40',
    });
    const dangling = chunk({
      id: 'c-2-2',
      page: 2,
      text: 'La estructura de la relación depende de',
    });
    const nextPageHeading = chunk({
      id: 'c-3-1',
      page: 3,
      type: 'heading',
      text: 'Capítulo 2',
    });

    const summary = summarizeReadingQuality(
      doc([...cleanParas, weirdProse, dangling, nextPageHeading], { pdfPages: 3 }),
    );

    expect(summary.auditVersion).toBe(AUDIT_RULESET_VERSION);
    expect(summary.qualityScore).toBe(100);
    expect(summary.defectDensity).toBe(0);
    expect(summary.outliers.map((o) => o.chunkId)).toContain('c-2-1');
    expect(summary.outliers.map((o) => o.chunkId)).toContain('c-2-2');
  });
});
