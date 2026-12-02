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

	it('sizes flow node widths and edge gaps dynamically, adds label pill backdrops, curves non-adjacent edges, and auto-switches wide LR flows to TB', () => {
		// Reproduces Pro Git Figura 1 ("Base de Versiones Local" + "checkout / checkin" + "parche 1 → 2 → 3")
		const fig1 = parseDiagramSpec(
			JSON.stringify({
				kind: 'flow',
				direction: 'LR',
				caption: 'Figura 1. Control de versiones local.',
				nodes: [
					{ id: 'wd', label: 'Archivo local', sub: 'Equipo del usuario' },
					{ id: 'db', label: 'Base de Versiones Local', sub: 'RCS / parches en disco', accent: true },
					{ id: 'v3', label: 'Versión 1 → 2 → 3', sub: 'Historial local único' },
				],
				edges: [
					{ from: 'wd', to: 'db', label: 'checkout / checkin' },
					{ from: 'db', to: 'v3', label: 'parche 1 → 2 → 3' },
					{ from: 'wd', to: 'v3', label: 'atajo directo', dashed: true },
				],
			}),
		)!;

		const svg = renderDiagramSvg(fig1);
		// Base de Versiones Local (23 chars) must get a wider box than 152px
		const widths = [...svg.matchAll(/<rect x="[^"]+" y="[^"]+" width="(\d+)" height="\d+" rx="8"/g)].map((m) =>
			Number(m[1]),
		);
		expect(widths.some((w) => w >= 200)).toBe(true);
		// Edge label pill backdrop must exist
		expect(svg).toContain('fill="var(--w-panel)"');
		// Non-adjacent edge wd -> v3 must render as a curved quadratic path
		expect(svg).toMatch(/<path d="M [^"]+ Q [^"]+"/);

		// Wide 5-node LR flow must auto-switch to TB for readability
		const wide = parseDiagramSpec(
			JSON.stringify({
				kind: 'flow',
				direction: 'LR',
				nodes: [
					{ id: 'n1', label: 'Estaciones de Trabajo LAN', sub: 'Subred 1' },
					{ id: 'n2', label: 'Router Interno Corporativo', sub: 'Subred 2' },
					{ id: 'n3', label: 'Servidores de Aplicaciones', sub: 'Subred 3' },
					{ id: 'n4', label: 'Firewall Perimetral', sub: 'DMZ' },
					{ id: 'n5', label: 'Internet Externa', sub: 'WAN' },
				],
				edges: [
					{ from: 'n1', to: 'n2', label: 'red interna' },
					{ from: 'n2', to: 'n3', label: 'servicios' },
					{ from: 'n3', to: 'n4', label: 'tráfico' },
					{ from: 'n4', to: 'n5', label: 'autorizado' },
				],
			}),
		)!;
		const wideSvg = renderDiagramSvg(wide);
		const viewBox = /viewBox="0 0 (\d+) (\d+)"/.exec(wideSvg);
		expect(viewBox).not.toBeNull();
		// In TB mode, height > width
		expect(Number(viewBox![2])).toBeGreaterThan(Number(viewBox![1]));
	});

	it('guarantees zero node-box or edge-pill collisions in SVG geometry and enforces CSS hyphenation limits', async () => {
		const spec = parseDiagramSpec(
			JSON.stringify({
				kind: 'flow',
				direction: 'LR',
				nodes: [
					{ id: 'a', label: 'Archivo local', sub: 'Equipo' },
					{ id: 'b', label: 'Base de Versiones Local', sub: 'RCS / parches' },
					{ id: 'c', label: 'Versión 1 → 2 → 3', sub: 'Historial' },
				],
				edges: [
					{ from: 'a', to: 'b', label: 'checkout / checkin' },
					{ from: 'b', to: 'c', label: 'parche 1 → 2 → 3' },
				],
			}),
		)!;
		const svg = renderDiagramSvg(spec);
		const nodeRects = [
			...svg.matchAll(/<rect x="(\d+)" y="(\d+)" width="(\d+)" height="(\d+)" rx="8"/g),
		].map((m) => ({
			x1: Number(m[1]),
			y1: Number(m[2]),
			x2: Number(m[1]) + Number(m[3]),
			y2: Number(m[2]) + Number(m[4]),
		}));
		const pillRects = [
			...svg.matchAll(
				/<rect x="(\d+)" y="(\d+)" width="(\d+)" height="(\d+)" rx="4" fill="var\(--w-panel\)"/g,
			),
		].map((m) => ({
			x1: Number(m[1]),
			y1: Number(m[2]),
			x2: Number(m[1]) + Number(m[3]),
			y2: Number(m[2]) + Number(m[4]),
		}));

		expect(nodeRects.length).toBe(3);
		expect(pillRects.length).toBe(2);
		for (const pill of pillRects) {
			for (const node of nodeRects) {
				const overlapsX = pill.x1 < node.x2 && pill.x2 > node.x1;
				const overlapsY = pill.y1 < node.y2 && pill.y2 > node.y1;
				expect(overlapsX && overlapsY).toBe(false);
			}
		}

		const { readFileSync } = await import('node:fs');
		const { resolve } = await import('node:path');
		const css = readFileSync(resolve(process.cwd(), 'src/features/book/reader/reader-stage.css'), 'utf8');
		expect(css).toContain('hyphenate-limit-chars:10 4 4;');
		expect(css).toContain('hyphens:none;');
	});
});
