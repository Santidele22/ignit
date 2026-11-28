import { describe, expect, it } from 'vitest';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import {
  applyPdfOutlinesToDocument,
  extractPdfOutlinesFromBuffer,
} from './reading.pdf-outlines.js';
import type { BookReadingDocument, ReadingChunk } from './reading.types.js';

function chunk(overrides: Partial<ReadingChunk> & Pick<ReadingChunk, 'id' | 'type' | 'page' | 'text'>): ReadingChunk {
  return {
    offset: 0,
    mood: 'espera',
    cues: [],
    ...overrides,
  };
}

describe('reading.pdf-outlines (T2)', () => {
  it('returns empty array for a PDF without /Outlines', async () => {
    const pdf = await PDFDocument.create();
    const font = await pdf.embedFont(StandardFonts.Helvetica);
    const page = pdf.addPage();
    page.drawText('No bookmarks here', { x: 50, y: 700, font, size: 12 });
    const bytes = await pdf.save();

    const outlines = await extractPdfOutlinesFromBuffer(Buffer.from(bytes));
    expect(outlines).toEqual([]);
  });

  it('replaces heuristic TOC with native /Outlines and aligns matching heading levels', () => {
    const doc: BookReadingDocument = {
      bookId: '77',
      pdfPages: 30,
      ocrPending: false,
      chunks: [
        chunk({ id: 'p0001.0001', type: 'meta', zone: 'frontmatter', page: 1, text: 'Editorial X' }),
        chunk({ id: 'p0002.0001', type: 'toc', zone: 'toc', page: 2, text: 'Noisy\t1' }),
        chunk({ id: 'p0005.0001', type: 'para', zone: 'body', page: 5, text: '1. Introducción' }),
        chunk({ id: 'p0005.0002', type: 'para', zone: 'body', page: 5, text: 'Texto del capítulo.' }),
        chunk({ id: 'p0008.0001', type: 'heading', zone: 'body', page: 8, text: '1.1 Arquitectura', level: 1 }),
      ],
    };

    const result = applyPdfOutlinesToDocument(doc, [
      { title: '1. Introducción', page: 5, level: 1 },
      { title: '1.1 Arquitectura', page: 8, level: 2 },
    ]);

    const toc = result.chunks.find((c) => c.type === 'toc');
    expect(toc?.text).toBe('1. Introducción\t5\n1.1 Arquitectura\t8');
    expect(result.chunks.find((c) => c.id === 'p0005.0001')).toMatchObject({
      type: 'heading',
      level: 1,
    });
    expect(result.chunks.find((c) => c.id === 'p0008.0001')).toMatchObject({
      type: 'heading',
      level: 2,
    });
  });

  it('inserts a toc chunk before body when no heuristic toc existed and outlines are present', () => {
    const doc: BookReadingDocument = {
      bookId: '78',
      pdfPages: 20,
      ocrPending: false,
      chunks: [
        chunk({ id: 'p0001.0001', type: 'meta', zone: 'frontmatter', page: 1, text: 'Portada' }),
        chunk({ id: 'p0003.0001', type: 'heading', zone: 'body', page: 3, text: 'Capítulo I', level: 1 }),
      ],
    };

    const result = applyPdfOutlinesToDocument(doc, [
      { title: 'Capítulo I', page: 3, level: 1 },
      { title: 'Capítulo II', page: 10, level: 1 },
    ]);

    expect(result.chunks.map((c) => c.type)).toEqual(['meta', 'toc', 'heading']);
    expect(result.chunks[1]?.text).toBe('Capítulo I\t3\nCapítulo II\t10');
  });
});
