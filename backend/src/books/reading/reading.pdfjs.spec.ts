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

  it('attaches LaTeX out-of-stream subscripts inline sorted by X instead of flushing to trailing line', () => {
    const text = groupTextItemsIntoPageText([
      { str: '{(A', width: 16, transform: [10, 0, 0, 10, 72, 700], hasEOL: false },
      { str: ': D', width: 14, transform: [10, 0, 0, 10, 94, 700], hasEOL: false },
      { str: '), (A', width: 22, transform: [10, 0, 0, 10, 114, 700], hasEOL: false },
      { str: ': D', width: 14, transform: [10, 0, 0, 10, 142, 700], hasEOL: false },
      { str: ')}', width: 10, transform: [10, 0, 0, 10, 162, 700], hasEOL: true },
      // Subscripts emitted after hasEOL at dy = 3.8pt and smaller fontSize = 7pt
      { str: '1', width: 4, transform: [7, 0, 0, 7, 89, 696.2], hasEOL: false },
      { str: '1', width: 4, transform: [7, 0, 0, 7, 109, 696.2], hasEOL: false },
      { str: '2', width: 4, transform: [7, 0, 0, 7, 137, 696.2], hasEOL: false },
      { str: '2', width: 4, transform: [7, 0, 0, 7, 157, 696.2], hasEOL: true },
    ]);

    expect(text).toBe('{(A₁ : D₁), (A₂ : D₂)}');
  });

  it('emits tab separators for compact X-aligned academic tables with 8-12pt column gaps', () => {
    const text = groupTextItemsIntoPageText([
      { str: 'codfac', width: 28, transform: [9, 0, 0, 9, 72, 700], hasEOL: false },
      { str: 'fecha', width: 24, transform: [9, 0, 0, 9, 110, 700], hasEOL: false },
      { str: 'codcli', width: 24, transform: [9, 0, 0, 9, 144, 700], hasEOL: true },
      { str: '6654', width: 22, transform: [9, 0, 0, 9, 72, 688], hasEOL: false },
      { str: '31/07/10', width: 26, transform: [9, 0, 0, 9, 110, 688], hasEOL: false },
      { str: '357', width: 16, transform: [9, 0, 0, 9, 144, 688], hasEOL: true },
      { str: '6659', width: 22, transform: [9, 0, 0, 9, 72, 676], hasEOL: false },
      { str: '08/08/10', width: 26, transform: [9, 0, 0, 9, 110, 676], hasEOL: false },
      { str: '342', width: 16, transform: [9, 0, 0, 9, 144, 676], hasEOL: true },
    ]);

    expect(text).toBe('codfac\tfecha\tcodcli\n6654\t31/07/10\t357\n6659\t08/08/10\t342');
  });

  it('splits side-by-side multi-column tables separated by a wide vertical gutter into sequential blocks', () => {
    const text = groupTextItemsIntoPageText([
      { str: 'codfac', width: 28, transform: [9, 0, 0, 9, 50, 700], hasEOL: false },
      { str: 'linea', width: 22, transform: [9, 0, 0, 9, 92, 700], hasEOL: false },
      { str: 'stock', width: 22, transform: [9, 0, 0, 9, 260, 700], hasEOL: false },
      { str: 'dto', width: 16, transform: [9, 0, 0, 9, 298, 700], hasEOL: true },
      { str: '6643', width: 22, transform: [9, 0, 0, 9, 50, 688], hasEOL: false },
      { str: '1', width: 8, transform: [9, 0, 0, 9, 92, 688], hasEOL: false },
      { str: '15', width: 12, transform: [9, 0, 0, 9, 260, 688], hasEOL: false },
      { str: '0', width: 8, transform: [9, 0, 0, 9, 298, 688], hasEOL: true },
      { str: '6645', width: 22, transform: [9, 0, 0, 9, 50, 676], hasEOL: false },
      { str: '2', width: 8, transform: [9, 0, 0, 9, 92, 676], hasEOL: false },
      { str: '3', width: 8, transform: [9, 0, 0, 9, 260, 676], hasEOL: false },
      { str: '5', width: 8, transform: [9, 0, 0, 9, 298, 676], hasEOL: true },
    ]);

    expect(text).toBe(
      'codfac\tlinea\n6643\t1\n6645\t2\n\nstock\tdto\n15\t0\n3\t5',
    );
  });
});
