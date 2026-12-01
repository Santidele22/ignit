import { describe, expect, it } from 'vitest';
import { assemblePageLines } from './reading.pdf-layout.js';
import type { PdfXmlPage, PdfXmlSpan } from './reading.types.js';

function span(text: string, left: number, width: number, top = 100): PdfXmlSpan {
  return {
    top,
    left,
    width,
    height: 14,
    fontId: '1',
    fontSize: 12,
    runs: [{ text }],
    text,
    isBold: false,
    isItalic: false,
    isMono: false,
  };
}

describe('reading.pdf-layout overlap deduplication', () => {
  it('strips overlapping boundary duplicate characters across adjacent spans on the same line', () => {
    const page: PdfXmlPage = {
      number: 1,
      width: 600,
      height: 800,
      spans: [
        span('Como', 72, 32),
        span('o hemos mencionado,', 100, 110),
        span(', sigue', 207, 42),
      ],
    };

    const lines = assemblePageLines(page, 12);
    expect(lines).toHaveLength(1);
    expect(lines[0].text).toBe('Como hemos mencionado, sigue');
  });

  it('drops a contained 1-char duplicate span overlapping the tail of the previous span', () => {
    const page: PdfXmlPage = {
      number: 1,
      width: 600,
      height: 800,
      spans: [span('socket', 72, 38), span('t', 106, 5), span('(IP)', 116, 20)],
    };

    const lines = assemblePageLines(page, 12);
    expect(lines).toHaveLength(1);
    expect(lines[0].text).toBe('socket (IP)');
  });
});
