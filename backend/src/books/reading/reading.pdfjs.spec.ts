import { PDFDocument, StandardFonts } from 'pdf-lib';
import { describe, expect, it } from 'vitest';
import { extractPagesWithPdfJs, groupTextItemsIntoPageText } from './reading.pdfjs.js';

describe('reading.pdfjs', () => {
  it('extracts multi-page text using pdfjs-dist with CMap/encoding support', async () => {
    const doc = await PDFDocument.create();
    const font = await doc.embedFont(StandardFonts.Helvetica);

    const page1 = doc.addPage([600, 800]);
    page1.drawText('Capitulo Uno', { x: 72, y: 720, size: 20, font });
    page1.drawText('Primera linea de prosa clara en espanol.', { x: 72, y: 680, size: 12, font });

    const page2 = doc.addPage([600, 800]);
    page2.drawText('Segunda pagina del libro con texto real.', { x: 72, y: 720, size: 12, font });

    const bytes = Buffer.from(await doc.save());
    const pages = await extractPagesWithPdfJs(bytes);

    expect(pages).not.toBeNull();
    expect(pages).toHaveLength(2);
    expect(pages![0]).toContain('Capitulo Uno');
    expect(pages![0]).toContain('Primera linea de prosa clara en espanol.');
    expect(pages![1]).toContain('Segunda pagina del libro con texto real.');
  });

  it('returns null gracefully on invalid/corrupt bytes', async () => {
    const pages = await extractPagesWithPdfJs(Buffer.from('not a pdf'));
    expect(pages).toBeNull();
  });

  it('deduplicates faux-bold and overlapping boundary glyphs on the same line', () => {
    const text = groupTextItemsIntoPageText([
      // Faux-bold duplicate span at nearly identical (x, y)
      { str: 'Como', width: 32, transform: [12, 0, 0, 12, 72, 700], hasEOL: false },
      { str: 'Como', width: 32, transform: [12, 0, 0, 12, 72.4, 700], hasEOL: false },
      // Overlapping boundary glyph ('o' repeated at start of next span)
      { str: 'o hemos', width: 46, transform: [12, 0, 0, 12, 100, 700], hasEOL: false },
      // Split word without space gap + duplicated trailing char
      { str: 'socket', width: 36, transform: [12, 0, 0, 12, 152, 700], hasEOL: false },
      { str: 't', width: 5, transform: [12, 0, 0, 12, 184, 700], hasEOL: false },
      { str: '(IP)', width: 20, transform: [12, 0, 0, 12, 194, 700], hasEOL: true },
    ]);

    expect(text).toBe('Como hemos socket (IP)');
  });

  it('preserves legitimate double letters when bounding boxes do not overlap', () => {
    const text = groupTextItemsIntoPageText([
      { str: 'book', width: 28, transform: [12, 0, 0, 12, 72, 700], hasEOL: false },
      { str: 'keeper', width: 38, transform: [12, 0, 0, 12, 100.2, 700], hasEOL: false },
      { str: 'class', width: 28, transform: [12, 0, 0, 12, 144, 700], hasEOL: true },
    ]);

    expect(text).toBe('bookkeeper class');
  });

  it('preserves tab column separators for wide horizontal gaps in PDF tables', () => {
    const text = groupTextItemsIntoPageText([
      { str: 'Sim – Yes', width: 55, transform: [12, 0, 0, 12, 72, 700], hasEOL: false },
      { str: 'quando – when', width: 80, transform: [12, 0, 0, 12, 220, 700], hasEOL: true },
      { str: 'Não – No', width: 52, transform: [12, 0, 0, 12, 72, 684], hasEOL: false },
      { str: 'fazer – to do', width: 72, transform: [12, 0, 0, 12, 220, 684], hasEOL: true },
    ]);

    expect(text).toBe('Sim – Yes\tquando – when\nNão – No\tfazer – to do');
  });
});
