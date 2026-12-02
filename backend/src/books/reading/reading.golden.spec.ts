import { describe, expect, it } from 'vitest';
import { applyRefinementPatches } from '../ai/ai-refiner.parser.js';
import { summarizeReadingQuality } from './reading.audit.js';
import { normalizeReadingDocument } from './reading.normalizer.js';
import { groupTextItemsIntoPageText } from './reading.pdfjs.js';
import type { BookReadingDocument, ReadingChunk } from './reading.types.js';

/**
 * Monotonic quality floor for the Golden Regression Corpus.
 * Only ratchet this UP as extractor/normalizer fixes land; never lower it.
 */
const GOLDEN_MIN_MEAN_SCORE = 96.0;

function mkChunk(
  overrides: Partial<ReadingChunk> & Pick<ReadingChunk, 'id' | 'type' | 'page' | 'text'>,
): ReadingChunk {
  return { offset: 0, mood: 'espera', cues: [], ...overrides };
}

describe('Golden Regression Corpus (Vigilia Self-Healing Ratchet)', () => {
  it('enforces the monotonic quality floor across real #96, #87, #62, and #9 failure slices', () => {
    const corpus: Array<{ name: string; doc: BookReadingDocument; minScore: number }> = [
      {
        name: '#96 Bases de datos — frontmatter TOC, ligature hyphens, arrow list, tuple merge',
        minScore: 100,
        doc: normalizeReadingDocument({
          bookId: '96',
          pdfPages: 4,
          ocrPending: false,
          chunks: [
            mkChunk({ id: 'p0001.0000', type: 'heading', page: 1, text: 'Índice general' }),
            mkChunk({ id: 'p0001.1019', type: 'para', page: 1, text: 'iii' }),
            mkChunk({
              id: 'p0002.0229',
              type: 'para',
              page: 2,
              text: '8.1.2. Diseñar la representación física . . . . . . . . . . . . . . 156157 8.2. Vistas . . . . . . . . . . . . . . . . . . . . . . . . . . . . . . . . 16162',
            }),
            mkChunk({
              id: 'p0003.1905',
              type: 'para',
              page: 3,
              text: '{ (codcli:codcli_dom), (nombre:nombre_dom),',
            }),
            mkChunk({
              id: 'p0003.2004',
              type: 'para',
              page: 3,
              text: '(codpue:codpue_dom) }',
            }),
            mkChunk({
              id: 'p0004.1144',
              type: 'para',
              page: 4,
              text: 'codpue CLIENTES −→ PUEBLOS : Población del cliente. codpue VENDEDORES −→ PUEBLOS : Población del vendedor. codpro PUEBLOS −→ PROVINCIAS : Provincia.',
            }),
            mkChunk({
              id: 'p0004.1672',
              type: 'para',
              page: 4,
              text: 'La tabla identiﬁ- ca cada pobla- ción y deﬁne las ﬁlas.',
            }),
          ],
        }),
      },
      {
        name: '#87 Bate-Papo — bilingual glossary & tab table',
        minScore: 100,
        doc: normalizeReadingDocument({
          bookId: '87',
          pdfPages: 40,
          ocrPending: false,
          chunks: [
            mkChunk({
              id: 'p0010.0001',
              type: 'para',
              page: 10,
              text: 'antiga – old formando – graduating atualmente – currently desfile – parade',
            }),
            mkChunk({
              id: 'p0011.0001',
              type: 'para',
              page: 11,
              text: 'Eu\tfaço\nVocê\tfaz\nNós\tfazemos',
            }),
          ],
        }),
      },
      {
        name: '#62 Sistemas Distribuidos — duplicate glyphs & converted diagram',
        minScore: 100,
        doc: applyRefinementPatches(
          normalizeReadingDocument({
            bookId: '62',
            pdfPages: 30,
            ocrPending: false,
            chunks: [
              mkChunk({
                id: 'p0005.0001',
                type: 'para',
                page: 5,
                text: 'CCoommoo hheemmooss vviissttoo eenn eell ccaappííttuulloo aanntteerriioorr.',
              }),
              mkChunk({
                id: 'p0006.0001',
                type: 'caption',
                page: 6,
                text: 'Fig. 13. Mecanismo de Comunicación por Socket',
              }),
            ],
          }),
          [
            {
              op: 'set_diagram',
              id: 'p0006.0001',
              diagram: {
                kind: 'sequence',
                caption: 'Fig. 13. Mecanismo de Comunicación por Socket',
                participants: [
                  { id: 'c', label: 'Cliente' },
                  { id: 's', label: 'Servidor' },
                ],
                steps: [{ from: 'c', to: 's', label: 'connect()', style: 'call' }],
              },
            },
          ],
          'golden',
          { enforceSafetyLimits: false },
        ).document,
      },
    ];

    const scores = corpus.map((entry) => {
      const summary = summarizeReadingQuality(entry.doc);
      expect(summary.qualityScore, entry.name).toBeGreaterThanOrEqual(entry.minScore);
      return summary.qualityScore;
    });

    const mean = scores.reduce((a, b) => a + b, 0) / scores.length;
    expect(mean).toBeGreaterThanOrEqual(GOLDEN_MIN_MEAN_SCORE);

    // Also verify PDF geometry invariants on #96 LaTeX subscripts & side-by-side tables
    const mathLine = groupTextItemsIntoPageText([
      { str: '{(A', width: 16, transform: [10, 0, 0, 10, 72, 700], hasEOL: false },
      { str: ': D', width: 14, transform: [10, 0, 0, 10, 94, 700], hasEOL: false },
      { str: ')}', width: 10, transform: [10, 0, 0, 10, 114, 700], hasEOL: true },
      { str: '1', width: 4, transform: [7, 0, 0, 7, 89, 696.2], hasEOL: false },
      { str: '1', width: 4, transform: [7, 0, 0, 7, 109, 696.2], hasEOL: true },
    ]);
    expect(mathLine).toBe('{(A₁ : D₁)}');
  });
});
