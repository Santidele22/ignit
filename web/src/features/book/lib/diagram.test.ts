import { describe, expect, it } from 'vitest';
import { prepareBookDisplayItems } from './displayItems';
import { diagramPlainText, parseDiagramSpec, renderDiagramSvg } from './diagram';

describe('Vigilia deterministic diagram renderer (v0.0.1)', () => {
	it('parses and renders a sequence diagram SVG with XML-escaped labels', () => {
		const raw = JSON.stringify({
			kind: 'sequence',
			caption: 'Fig. 13. Mecanismo de Comunicación por Socket',
			participants: [
				{ id: 'client', label: 'Cliente <A>', sub: 'IP_A : puerto' },
				{ id: 'server', label: 'Servidor', sub: 'IP_B : puerto' },
			],
			steps: [
				{ from: 'server', to: 'server', label: 'socket() -> listen()', style: 'self' },
				{ from: 'client', to: 'server', label: 'connect()', style: 'call' },
				{ from: 'server', to: 'client', label: 'accept()', style: 'reply' },
				{ from: 'client', to: 'server', label: 'close()', style: 'dashed' },
			],
		});

		const spec = parseDiagramSpec(raw);
		expect(spec?.kind).toBe('sequence');
		const svg = renderDiagramSvg(spec!);
		expect(svg).toContain('<svg ');
		expect(svg).toContain('Cliente &lt;A&gt;');
		expect(svg).not.toContain('<A>');
		expect(svg).toContain('var(--aka)');
		expect(diagramPlainText(spec!)).toContain('Fig. 13');
	});

	it('parses and renders a flow diagram SVG (LR and TB)', () => {
		const spec = parseDiagramSpec(
			JSON.stringify({
				kind: 'flow',
				direction: 'LR',
				caption: 'Arquitectura cliente-servidor',
				nodes: [
					{ id: 'c', label: 'Cliente' },
					{ id: 'm', label: 'Middleware', accent: true },
					{ id: 's', label: 'Servidor' },
				],
				edges: [
					{ from: 'c', to: 'm', label: 'RPC' },
					{ from: 'm', to: 's', label: 'TCP', dashed: true },
				],
			}),
		);
		expect(spec?.kind).toBe('flow');
		const svg = renderDiagramSvg(spec!);
		expect(svg).toContain('<svg ');
		expect(svg).toContain('Middleware');
		expect(svg).toContain('stroke-dasharray');
	});

	it('rejects malformed or dangling-reference diagram specs', () => {
		expect(parseDiagramSpec('not json')).toBeNull();
		expect(
			parseDiagramSpec(
				JSON.stringify({
					kind: 'flow',
					nodes: [
						{ id: 'a', label: 'A' },
						{ id: 'b', label: 'B' },
					],
					edges: [{ from: 'a', to: 'ghost' }],
				}),
			),
		).toBeNull();
	});

	it('maps diagram chunks in buildBookDisplayItems without dropping them as noise', () => {
		const diagramJson = JSON.stringify({
			kind: 'sequence',
			caption: 'Fig. 13. Socket',
			participants: [
				{ id: 'c', label: 'Cliente' },
				{ id: 's', label: 'Servidor' },
			],
			steps: [{ from: 'c', to: 's', label: 'connect()', style: 'call' }],
		});

		const { items } = prepareBookDisplayItems(
			[
				{
					id: 'p0020.1437',
					page: 20,
					offset: 1437,
					type: 'diagram',
					text: diagramJson,
					mood: 'espera',
					cues: [],
				},
			],
			25,
			{ title: 'Aplicaciones distribuidas', author: 'Patricia Bazán' },
		);

		expect(items).toHaveLength(1);
		expect(items[0].kind).toBe('diagram');
	});
});
