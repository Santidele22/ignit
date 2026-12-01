import { describe, expect, it } from 'vitest';
import { validateDiagramSpec } from './reading.diagram.js';
import { applyRefinementPatches, validateRefinerPatches } from '../ai/ai-refiner.parser.js';
import { normalizeReadingDocument } from './reading.normalizer.js';
import type { BookReadingDocument } from './reading.types.js';

describe('reading.diagram (v0.0.1 deterministic diagram spec)', () => {
  it('validates sequence and flow diagrams and rejects dangling references', () => {
    const seq = validateDiagramSpec({
      kind: 'sequence',
      caption: 'Fig. 13. Mecanismo de Comunicación por Socket',
      participants: [
        { id: 'client', label: 'Cliente', sub: 'IP_A : puerto' },
        { id: 'server', label: 'Servidor', sub: 'IP_B : puerto' },
      ],
      steps: [
        { from: 'client', to: 'server', label: 'connect()', style: 'call' },
        { from: 'server', to: 'client', label: 'accept()', style: 'reply' },
      ],
    });
    expect(seq).not.toBeNull();
    expect(seq?.kind).toBe('sequence');

    const flow = validateDiagramSpec({
      kind: 'flow',
      direction: 'LR',
      caption: 'Pipeline de lectura',
      nodes: [
        { id: 'pdf', label: 'PDF / EPUB' },
        { id: 'igb', label: 'Bundle IGB1', accent: true },
        { id: 'vigilia', label: 'Vigilia' },
      ],
      edges: [
        { from: 'pdf', to: 'igb', label: 'extract' },
        { from: 'igb', to: 'vigilia', label: 'render' },
      ],
    });
    expect(flow).not.toBeNull();
    expect(flow?.kind).toBe('flow');

    // Reject dangling participant reference
    expect(
      validateDiagramSpec({
        kind: 'sequence',
        participants: [
          { id: 'a', label: 'A' },
          { id: 'b', label: 'B' },
        ],
        steps: [{ from: 'a', to: 'missing', label: 'call' }],
      }),
    ).toBeNull();
  });

  it('applies set_diagram manual patch and preserves diagram JSON across normalizeReadingDocument', () => {
    const doc: BookReadingDocument = {
      bookId: '62',
      pdfPages: 25,
      ocrPending: false,
      extractorVersion: 7,
      chunks: [
        {
          id: 'p0020.1437',
          page: 20,
          offset: 1437,
          type: 'caption',
          text: 'Fig. 13. Mecanismo de Comunicación por Socket',
          mood: 'espera',
          cues: [],
        },
      ],
    };

    const patches = validateRefinerPatches([
      {
        op: 'set_diagram',
        id: 'p0020.1437',
        diagram: {
          kind: 'sequence',
          caption: 'Fig. 13. Mecanismo de Comunicación por Socket',
          participants: [
            { id: 'client', label: 'Cliente' },
            { id: 'server', label: 'Servidor' },
          ],
          steps: [{ from: 'client', to: 'server', label: 'connect()', style: 'call' }],
        },
      },
    ]);
    expect(patches).toHaveLength(1);

    const applied = applyRefinementPatches(doc, patches, 'manual-admin', {
      enforceSafetyLimits: false,
    });
    expect(applied.summary.applied).toBe(true);
    expect(applied.document.chunks[0].type).toBe('diagram');

    const normalized = normalizeReadingDocument(applied.document);
    expect(normalized.chunks[0].type).toBe('diagram');
    expect(JSON.parse(normalized.chunks[0].text)).toMatchObject({
      kind: 'sequence',
      caption: 'Fig. 13. Mecanismo de Comunicación por Socket',
    });
  });
});
