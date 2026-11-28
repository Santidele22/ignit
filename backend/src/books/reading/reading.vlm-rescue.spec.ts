import { describe, expect, it, vi } from 'vitest';
import {
  applySelectiveVlmRescue,
  detectPagesNeedingVlmRescue,
  parseVlmBlocksResponse,
} from './reading.vlm-rescue.js';
import type { BookReadingDocument, ReadingChunk } from './reading.types.js';

function chunk(overrides: Partial<ReadingChunk> & Pick<ReadingChunk, 'id' | 'type' | 'page' | 'text'>): ReadingChunk {
  return {
    offset: 0,
    mood: 'espera',
    cues: [],
    ...overrides,
  };
}

describe('reading.vlm-rescue (T8)', () => {
  it('does not trigger VLM rescue on clean native pages', async () => {
    const doc: BookReadingDocument = {
      bookId: '1',
      pdfPages: 5,
      ocrPending: false,
      chunks: [
        chunk({
          id: 'p0001.0001',
          type: 'para',
          page: 1,
          text: 'Esta es una página perfectamente legible en español con puntuación normal y vocabulario claro.',
        }),
      ],
    };

    expect(detectPagesNeedingVlmRescue(doc)).toEqual([]);
    const fetchSpy = vi.fn();
    const out = await applySelectiveVlmRescue(doc, '/tmp/fake.pdf', {
      env: { VLM_RESCUE_ENABLED: 'true', VLM_RESCUE_API_KEY: 'sk-test' },
      fetchImpl: fetchSpy as unknown as typeof fetch,
    });
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(out).toEqual(doc);
  });

  it('rescues illegible/corrupt pages with strict schema validation and falls back on invalid JSON or timeout', async () => {
    const doc: BookReadingDocument = {
      bookId: '2',
      pdfPages: 5,
      ocrPending: false,
      chunks: [
        chunk({
          id: 'p0001.0001',
          type: 'para',
          page: 1,
          text: 'Texto limpio de la primera página que no necesita rescate alguno.',
        }),
        chunk({
          id: 'p0002.0001',
          type: 'para',
          page: 2,
          text: '\uFFFD\uFFFD\uFFFD xqzz##@@!! \uFFFD\uFFFD',
        }),
      ],
    };

    expect(detectPagesNeedingVlmRescue(doc)).toEqual([2]);

    const validOut = await applySelectiveVlmRescue(doc, '/tmp/fake.pdf', {
      env: { VLM_RESCUE_ENABLED: 'true', VLM_RESCUE_API_KEY: 'sk-test' },
      renderPagePng: async () => 'ZmFrZS1wbmc=',
      fetchImpl: (async () =>
        new Response(
          JSON.stringify({
            choices: [
              {
                message: {
                  content: JSON.stringify({
                    blocks: [
                      { type: 'heading', level: 2, text: 'Tabla de costos' },
                      {
                        type: 'table',
                        text: 'Item\tValor\nA\t10',
                        headers: ['Item', 'Valor'],
                        rows: [['A', '10']],
                      },
                    ],
                  }),
                },
              },
            ],
          }),
          { status: 200 },
        )) as unknown as typeof fetch,
    });

    expect(validOut.chunks).toHaveLength(3);
    expect(validOut.chunks[1]).toMatchObject({ type: 'heading', page: 2, text: 'Tabla de costos' });
    expect(validOut.chunks[2]).toMatchObject({
      type: 'table',
      page: 2,
      headers: ['Item', 'Valor'],
      rows: [['A', '10']],
    });

    expect(parseVlmBlocksResponse('not-json')).toBeNull();
    const fallbackOut = await applySelectiveVlmRescue(doc, '/tmp/fake.pdf', {
      env: { VLM_RESCUE_ENABLED: 'true', VLM_RESCUE_API_KEY: 'sk-test' },
      renderPagePng: async () => 'ZmFrZS1wbmc=',
      fetchImpl: (async () => {
        throw new Error('timeout');
      }) as unknown as typeof fetch,
    });
    expect(fallbackOut).toEqual(doc);
  });
});
