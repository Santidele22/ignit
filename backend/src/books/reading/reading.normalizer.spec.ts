import { describe, expect, it } from 'vitest';
import type { BookReadingDocument, ReadingChunk } from './reading.types.js';
import { normalizeReadingDocument } from './reading.normalizer.js';
import { READING_EXTRACTOR_VERSION } from './reading.types.js';

function chunk(overrides: Partial<ReadingChunk> & Pick<ReadingChunk, 'id' | 'type' | 'page' | 'text'>): ReadingChunk {
  return {
    offset: 0,
    mood: 'espera',
    cues: [],
    ...overrides,
  };
}

describe('reading.normalizer (canonical idempotent zone normalizer)', () => {
  it('is strictly idempotent: normalize(normalize(doc)) === normalize(doc)', () => {
    const doc: BookReadingDocument = {
      bookId: '53',
      pdfPages: 120,
      ocrPending: false,
      extractorVersion: 3,
      chunks: [
        chunk({ id: 'p0001.0000', type: 'heading', page: 1, text: 'c b Universidad Militar Bolivariana de Venezuela' }),
        chunk({ id: 'p0002.0000', type: 'toc', page: 2, text: 'Edición :\t1937\nLugar :\tMadrid' }),
        chunk({ id: 'p0002.0005', type: 'heading', page: 2, text: 'L . . ,' }),
        chunk({ id: 'p0002.0009', type: 'para', page: 2, text: '¡E !' }),
        chunk({ id: 'p0002.0015', type: 'toc', page: 2, text: 'D R\tD\nP :\t1637\nF :\tD\nE : E C , M ,\t1937\nT : M G\tM' }),
        chunk({ id: 'p0003.0000', type: 'heading', page: 3, text: 'ÍNDICE' }),
        chunk({ id: 'p0003.0010', type: 'quote', page: 3, text: 'Páginas' }),
        chunk({
          id: 'p0003.0020',
          type: 'para',
          page: 3,
          text: 'DEDICATORIA A LORENZO DE MÉDICIS. 7 CAPÍTULO PRIMERO.—De las clases de principados. 9 CAPÍTULO II.—De los principados hereditarios. 13',
        }),
        chunk({ id: 'p0004.0000', type: 'heading', page: 4, text: 'CAPÍTULO PRIMERO', level: 1 }),
        chunk({
          id: 'p0004.0020',
          type: 'para',
          page: 4,
          text: 'Todos los Estados, todas las dominaciones que han ejercido y ejercen soberanía sobre los hombres, han sido y son repúblicas o principados.',
        }),
        chunk({ id: 'p0120.0000', type: 'heading', page: 120, text: 'COLOFÓN' }),
      ],
    };

    const once = normalizeReadingDocument(doc);
    const twice = normalizeReadingDocument(once);

    expect(twice).toEqual(once);
    expect(once.extractorVersion).toBe(READING_EXTRACTOR_VERSION);
  });

  it('assigns frontmatter, toc, body, and backmatter zones, drops stripped-glyph noise, and preserves Roman I/V/X headings', () => {
    const doc: BookReadingDocument = {
      bookId: '53',
      pdfPages: 120,
      ocrPending: false,
      chunks: [
        chunk({ id: 'p0001.0000', type: 'heading', page: 1, text: 'c b Universidad Militar Bolivariana de Venezuela' }),
        chunk({ id: 'p0002.0000', type: 'toc', page: 2, text: 'Edición :\t1937\nLugar :\tMadrid' }),
        chunk({ id: 'p0002.0005', type: 'heading', page: 2, text: 'L . . ,' }),
        chunk({ id: 'p0002.0009', type: 'para', page: 2, text: '¡E !' }),
        chunk({ id: 'p0002.0015', type: 'toc', page: 2, text: 'D R\tD\nP :\t1637\nF :\tD\nE : E C , M ,\t1937\nT : M G\tM' }),
        chunk({ id: 'p0003.0000', type: 'heading', page: 3, text: 'ÍNDICE' }),
        chunk({ id: 'p0003.0010', type: 'quote', page: 3, text: 'Páginas' }),
        chunk({
          id: 'p0003.0020',
          type: 'para',
          page: 3,
          text: 'CAPÍTULO XV.—De las cosas por que los hombres merecen alabanza. 76 CAPÍTULO XVI.—De la liberalidad. 78',
        }),
        chunk({ id: 'p0004.0000', type: 'heading', page: 4, text: 'I', level: 1 }),
        chunk({
          id: 'p0004.0020',
          type: 'para',
          page: 4,
          text: 'Todos los Estados, todas las dominaciones que han ejercido y ejercen soberanía sobre los hombres, han sido y son repúblicas o principados.',
        }),
        chunk({ id: 'p0005.0000', type: 'heading', page: 5, text: 'D', level: 2 }),
        chunk({ id: 'p0120.0000', type: 'heading', page: 120, text: 'COLOFÓN' }),
      ],
    };

    const normalized = normalizeReadingDocument(doc);

    expect(normalized.chunks.find((c) => c.id === 'p0001.0000')).toMatchObject({
      type: 'meta',
      zone: 'frontmatter',
      text: 'Universidad Militar Bolivariana de Venezuela',
    });
    expect(normalized.chunks.find((c) => c.id === 'p0002.0000')).toMatchObject({
      type: 'meta',
      zone: 'frontmatter',
    });
    expect(normalized.chunks.find((c) => c.id === 'p0002.0005')).toBeUndefined();
    expect(normalized.chunks.find((c) => c.id === 'p0002.0009')).toBeUndefined();
    expect(normalized.chunks.find((c) => c.id === 'p0002.0015')).toBeUndefined();
    expect(normalized.chunks.find((c) => c.id === 'p0003.0010')).toBeUndefined();
    expect(normalized.chunks.find((c) => c.id === 'p0003.0020')).toMatchObject({
      type: 'toc',
      zone: 'toc',
    });
    expect(normalized.chunks.find((c) => c.id === 'p0003.0020')?.text).toContain(
      'CAPÍTULO XV.—De las cosas por que los hombres merecen alabanza\t76',
    );
    expect(normalized.chunks.find((c) => c.id === 'p0004.0000')).toMatchObject({
      type: 'heading',
      text: 'I',
      zone: 'body',
    });
    expect(normalized.chunks.find((c) => c.id === 'p0004.0020')?.zone).toBe('body');
    expect(normalized.chunks.find((c) => c.id === 'p0005.0000')).toBeUndefined();
    expect(normalized.chunks.find((c) => c.id === 'p0120.0000')?.zone).toBe('backmatter');
  });

  it('demotes long sentence-like headings to para and shell/git # comments to code', () => {
    const doc: BookReadingDocument = {
      bookId: '9',
      pdfPages: 20,
      ocrPending: false,
      chunks: [
        chunk({
          id: 'p0012.0000',
          type: 'heading',
          page: 12,
          level: 2,
          text: '# Please enter the commit message for your changes. Lines starting # with will be ignored.',
        }),
        chunk({
          id: 'p0013.0000',
          type: 'heading',
          page: 13,
          level: 2,
          text: 'Jonathan Harker, un joven agente inmobiliario, viaja a Transilvania para cerrar una venta con el conde Drácula.',
        }),
      ],
    };

    const once = normalizeReadingDocument(doc);
    const twice = normalizeReadingDocument(once);
    expect(twice).toEqual(once);
    expect(once.chunks[0]).toMatchObject({ type: 'code', zone: 'body' });
    expect(once.chunks[0].level).toBeUndefined();
    expect(once.chunks[1]).toMatchObject({ type: 'para', zone: 'body' });
    expect(once.chunks[1].level).toBeUndefined();
  });

  it('preserves 1-letter dialogue turns, compact initialisms, math/code expressions, verse linebreaks, and high Roman sequences', () => {
    const doc: BookReadingDocument = {
      bookId: '99',
      pdfPages: 60,
      ocrPending: false,
      chunks: [
        chunk({ id: 'p0011.0000', type: 'toc', page: 2, text: 'I\tv\nA\t1' }),
        chunk({ id: 'p0012.0000', type: 'heading', page: 12, text: 'XLIX', level: 1 }),
        chunk({ id: 'p0013.0000', type: 'heading', page: 13, text: 'L', level: 1 }),
        chunk({ id: 'p0014.0000', type: 'dialogue', page: 14, text: '—¿Y?' }),
        chunk({ id: 'p0014.0010', type: 'para', page: 14, text: 'O.K.' }),
        chunk({ id: 'p0014.0020', type: 'para', page: 14, text: 'a² + b² = c²' }),
        chunk({ id: 'p0014.0030', type: 'para', page: 14, text: 'i++;' }),
        chunk({
          id: 'p0015.0000',
          type: 'verse',
          page: 15,
          text: 'Aquí me pongo a cantar\nal compás de la vigüela',
        }),
      ],
    };

    const out = normalizeReadingDocument(doc);
    expect(out.chunks.map((c) => c.id)).toEqual([
      'p0011.0000',
      'p0012.0000',
      'p0013.0000',
      'p0014.0000',
      'p0014.0010',
      'p0014.0020',
      'p0014.0030',
      'p0015.0000',
    ]);
    expect(out.chunks.find((c) => c.id === 'p0015.0000')?.text).toBe(
      'Aquí me pongo a cantar\nal compás de la vigüela',
    );
  });

  it('merges cross-page code blocks, cross-page hyphenated words, and 1-char dropcaps idempotently (T1)', () => {
    const doc: BookReadingDocument = {
      bookId: '101',
      pdfPages: 30,
      ocrPending: false,
      chunks: [
        chunk({
          id: 'p0010.0001',
          type: 'code',
          page: 10,
          text: 'function greet(name: string) {',
        }),
        chunk({
          id: 'p0011.0001',
          type: 'code',
          page: 11,
          text: '  return `Hello, ${name}`;',
        }),
        chunk({
          id: 'p0011.0002',
          type: 'para',
          page: 11,
          text: 'Esta es una frase sobre la cons-',
        }),
        chunk({
          id: 'p0012.0001',
          type: 'para',
          page: 12,
          text: 'trucción de lectores digitales.',
        }),
        chunk({
          id: 'p0013.0001',
          type: 'heading',
          page: 13,
          text: 'E',
          level: 2,
        }),
        chunk({
          id: 'p0013.0002',
          type: 'para',
          page: 13,
          text: 'n un lugar de la Mancha, de cuyo nombre no quiero acordarme.',
        }),
      ],
    };

    const once = normalizeReadingDocument(doc);
    const twice = normalizeReadingDocument(once);
    expect(twice).toEqual(once);

    expect(once.chunks).toHaveLength(3);
    expect(once.chunks[0]).toMatchObject({
      type: 'code',
      page: 10,
      text: 'function greet(name: string) {\n  return `Hello, ${name}`;',
    });
    expect(once.chunks[1]).toMatchObject({
      type: 'para',
      page: 11,
      text: 'Esta es una frase sobre la construcción de lectores digitales.',
    });
    expect(once.chunks[2]).toMatchObject({
      type: 'para',
      page: 13,
      text: 'En un lugar de la Mancha, de cuyo nombre no quiero acordarme.',
    });
  });

  it('detects and repairs periodic duplicate-glyph PDF corruption without touching healthy text', () => {
    const corrupted: BookReadingDocument = {
      bookId: '62',
      pdfPages: 20,
      ocrPending: false,
      extractorVersion: 7,
      chunks: [
        chunk({
          id: 'p0002.0000',
          page: 2,
          type: 'heading',
          level: 1,
          text: 'APPLICACIOONES, SSERVICIOS Y PROCESOS DISTTRIBUIDDOS',
        }),
        chunk({
          id: 'p0007.0037',
          page: 7,
          text: 'Coomo hemos mencionadoo, la principal motivación para construuir y utilizar ssistemas disstribuidos sse sustenta een la idea de compartir reecursos. La idea de recurrsos abarca desde un eleemento dee hardware -- impresorass, unidades de disco, memoria -, hhasta entidaddes de softwware - archivvos, bases dde datos, serrvicios, objetoos, elementoos multimediaa -.',
        }),
        chunk({
          id: 'p0017.1052',
          page: 17,
          text: 'Ell modelo dee objetos disstribuidos, ppor su parte,, sigue el paaradigma dee la orientacción a objettos donde caada objeto pposee un esstado interno y un compportamiento que será ppuesto en ejecución antte la llegadaa de un mennsaje que lo requiera.',
        }),
        chunk({
          id: 'p0020.1275',
          page: 20,
          type: 'list',
          items: [
            'Estableceer la dirección del socket t (IP, Nro. de puerto)',
            'Conocer la dirección dde destino',
          ],
          text: 'Estableceer la dirección del socket t (IP, Nro. de puerto)\nConocer la dirección dde destino',
        }),
      ],
    };

    const fixed = normalizeReadingDocument(corrupted);
    expect(fixed.chunks[0].text).toBe('APLICACIONES, SERVICIOS Y PROCESOS DISTRIBUIDOS');
    expect(fixed.chunks[1].text).toBe(
      'Como hemos mencionado, la principal motivación para construir y utilizar sistemas distribuidos se sustenta en la idea de compartir recursos. La idea de recursos abarca desde un elemento de hardware -- impresoras, unidades de disco, memoria -, hasta entidades de software - archivos, bases de datos, servicios, objetos, elementos multimedia -.',
    );
    expect(fixed.chunks[2].text).toBe(
      'El modelo de objetos distribuidos, por su parte, sigue el paradigma de la orientación a objetos donde cada objeto posee un estado interno y un comportamiento que será puesto en ejecución ante la llegada de un mensaje que lo requiera.',
    );
    expect(fixed.chunks[3].text).toBe(
      'Establecer la dirección del socket (IP, Nro. de puerto)\nConocer la dirección de destino',
    );
    expect(fixed.chunks[3].items).toEqual([
      'Establecer la dirección del socket (IP, Nro. de puerto)',
      'Conocer la dirección de destino',
    ]);

    // Healthy English and Spanish prose must stay untouched.
    const healthy: BookReadingDocument = {
      bookId: '63',
      pdfPages: 10,
      ocrPending: false,
      extractorVersion: 7,
      chunks: [
        chunk({
          id: 'p0001.0001',
          page: 1,
          text: 'The committee approved the bookkeeper class and the apple process running smoothly.',
        }),
        chunk({
          id: 'p0002.0001',
          page: 2,
          text: 'El desarrollo de la dirección de correo electrónico permite leer y creer sin error.',
        }),
      ],
    };
    const healthyNorm = normalizeReadingDocument(healthy);
    expect(healthyNorm.chunks[0].text).toBe(healthy.chunks[0].text);
    expect(healthyNorm.chunks[1].text).toBe(healthy.chunks[1].text);
  });

  it('converts bilingual glossary prose blocks into headerless 2-column tables without touching normal prose', () => {
    const doc: BookReadingDocument = {
      bookId: '87',
      pdfPages: 20,
      ocrPending: false,
      extractorVersion: 7,
      chunks: [
        chunk({
          id: 'p0018.0001',
          page: 18,
          type: 'para',
          text: 'antiga – old formando – graduating atualmente – currently desfile – parade com destaque – featuring',
        }),
        chunk({
          id: 'p0018.0002',
          page: 18,
          type: 'para',
          text: '"Sin duda –dicen ellos– esta noche lo deben de haber alzado y llevado a alguna parte."',
        }),
      ],
    };

    const normalized = normalizeReadingDocument(doc);
    expect(normalized.chunks[0].type).toBe('table');
    expect(normalized.chunks[0].headers).toBeUndefined();
    expect(normalized.chunks[0].rows).toEqual([
      ['antiga', 'old'],
      ['formando', 'graduating'],
      ['atualmente', 'currently'],
      ['desfile', 'parade'],
      ['com destaque', 'featuring'],
    ]);
    expect(normalized.chunks[1].type).toBe('para');
  });

  it('converts tab-aligned multi-line PDF/EPUB blocks into table chunks', () => {
    const doc: BookReadingDocument = {
      bookId: '87',
      pdfPages: 20,
      ocrPending: false,
      extractorVersion: 7,
      chunks: [
        chunk({
          id: 'p0010.0001',
          page: 10,
          type: 'para',
          text: 'Eu\tfaço\nVocê\tfaz\nNós\tfazemos',
        }),
      ],
    };

    const normalized = normalizeReadingDocument(doc);
    expect(normalized.chunks[0].type).toBe('table');
    expect(normalized.chunks[0].rows).toEqual([
      ['Eu', 'faço'],
      ['Você', 'faz'],
      ['Nós', 'fazemos'],
    ]);
  });

  it('normalizes Unicode ligatures, de-hyphenates intra-paragraph breaks, strips roman folios, and cleans spaced-dot TOCs with hyperref duplicate pages', () => {
    const doc: BookReadingDocument = {
      bookId: '96',
      pdfPages: 175,
      ocrPending: false,
      extractorVersion: 7,
      chunks: [
        chunk({ id: 'p0004.0000', type: 'heading', page: 4, text: 'Índice general' }),
        chunk({ id: 'p0004.1019', type: 'para', page: 4, text: 'iii' }),
        chunk({
          id: 'p0007.0229',
          type: 'para',
          page: 7,
          text: '8.1.2. Diseñar la representación física . . . . . . . . . . . . . . 156157 8.1.3. Diseñar los mecanismos de seguridad . . . . . . . . . . . 160161 8.2. Vistas . . . . . . . . . . . . . . . . . . . . . . . . . . . . . . . . 16162',
        }),
        chunk({ id: 'p0007.0533', type: 'para', page: 7, text: 'vi' }),
        chunk({
          id: 'p0030.1672',
          type: 'para',
          page: 30,
          text: 'La tabla identiﬁ- ca cada pobla- ción y deﬁne las ﬁlas.',
        }),
      ],
    };

    const normalized = normalizeReadingDocument(doc);
    expect(normalized.chunks.find((c) => c.id === 'p0004.1019')).toBeUndefined();
    expect(normalized.chunks.find((c) => c.id === 'p0007.0533')).toBeUndefined();
    expect(normalized.chunks.find((c) => c.id === 'p0007.0229')).toMatchObject({
      type: 'toc',
      text: '8.1.2. Diseñar la representación física\t156\n8.1.3. Diseñar los mecanismos de seguridad\t160\n8.2. Vistas\t161',
    });
    expect(normalized.chunks.find((c) => c.id === 'p0030.1672')?.text).toBe(
      'La tabla identifica cada población y define las filas.',
    );

    const dialogueDoc = normalizeReadingDocument({
      bookId: '99',
      pdfPages: 2,
      ocrPending: false,
      chunks: [
        chunk({
          id: 'p0001.0001',
          type: 'para',
          page: 1,
          text: '"Sin duda -dicen ellos- esta noche lo deben de haber alzado."',
        }),
      ],
    });
    expect(dialogueDoc.chunks[0]?.text).toBe(
      '"Sin duda -dicen ellos- esta noche lo deben de haber alzado."',
    );
  });

  it('converts arrow-mapping foreign-key paragraphs into lists and merges split tuple braces', () => {
    const doc: BookReadingDocument = {
      bookId: '96',
      pdfPages: 175,
      ocrPending: false,
      extractorVersion: 7,
      chunks: [
        chunk({
          id: 'p0026.1905',
          type: 'para',
          page: 26,
          text: '{ (codcli:codcli_dom), (nombre:nombre_dom), (codpostal:codpostal_dom),',
        }),
        chunk({
          id: 'p0026.2004',
          type: 'para',
          page: 26,
          text: '(codpue:codpue_dom) }',
        }),
        chunk({
          id: 'p0030.1144',
          type: 'para',
          page: 30,
          text: 'codpue CLIENTES −→ PUEBLOS : Población del cliente. codpue VENDEDORES −→ PUEBLOS : Población del vendedor. codpro PUEBLOS −→ PROVINCIAS : Provincia en la que se encuentra la población.',
        }),
      ],
    };

    const normalized = normalizeReadingDocument(doc);
    expect(normalized.chunks.find((c) => c.id === 'p0026.1905')?.text).toBe(
      '{ (codcli:codcli_dom), (nombre:nombre_dom), (codpostal:codpostal_dom), (codpue:codpue_dom) }',
    );
    expect(normalized.chunks.find((c) => c.id === 'p0026.2004')).toBeUndefined();
    expect(normalized.chunks.find((c) => c.id === 'p0030.1144')).toMatchObject({
      type: 'list',
      items: [
        'codpue CLIENTES −→ PUEBLOS : Población del cliente.',
        'codpue VENDEDORES −→ PUEBLOS : Población del vendedor.',
        'codpro PUEBLOS −→ PROVINCIAS : Provincia en la que se encuentra la población.',
      ],
    });
  });
});
