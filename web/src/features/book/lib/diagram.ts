export type SequenceStepStyle = 'call' | 'reply' | 'dashed' | 'self';

export interface SequenceDiagramParticipant {
	id: string;
	label: string;
	sub?: string;
}

export interface SequenceDiagramStep {
	from: string;
	to: string;
	label: string;
	style?: SequenceStepStyle;
}

export interface SequenceDiagramSpec {
	kind: 'sequence';
	caption?: string;
	participants: SequenceDiagramParticipant[];
	steps: SequenceDiagramStep[];
}

export interface FlowDiagramNode {
	id: string;
	label: string;
	sub?: string;
	accent?: boolean;
}

export interface FlowDiagramEdge {
	from: string;
	to: string;
	label?: string;
	dashed?: boolean;
}

export interface FlowDiagramSpec {
	kind: 'flow';
	caption?: string;
	direction?: 'LR' | 'TB';
	nodes: FlowDiagramNode[];
	edges: FlowDiagramEdge[];
}

export type DiagramSpec = SequenceDiagramSpec | FlowDiagramSpec;

const VALID_SEQ_STYLES = new Set<SequenceStepStyle>(['call', 'reply', 'dashed', 'self']);

function cleanStr(value: unknown, maxLen: number): string | null {
	if (typeof value !== 'string') return null;
	const trimmed = value.replace(/\s+/g, ' ').trim();
	if (!trimmed) return null;
	return trimmed.slice(0, maxLen);
}

function escapeXml(raw: string): string {
	return raw
		.replace(/&/g, '&amp;')
		.replace(/</g, '&lt;')
		.replace(/>/g, '&gt;')
		.replace(/"/g, '&quot;')
		.replace(/'/g, '&#39;');
}

export function parseDiagramSpec(rawText: string): DiagramSpec | null {
	let parsed: unknown;
	try {
		parsed = JSON.parse(rawText);
	} catch {
		return null;
	}
	if (typeof parsed !== 'object' || parsed === null) return null;
	const rec = parsed as Record<string, unknown>;
	const caption = cleanStr(rec.caption, 240) ?? undefined;

	if (rec.kind === 'sequence') {
		if (
			!Array.isArray(rec.participants) ||
			rec.participants.length < 2 ||
			rec.participants.length > 6
		) {
			return null;
		}
		if (!Array.isArray(rec.steps) || rec.steps.length < 1 || rec.steps.length > 20) {
			return null;
		}
		const participants: SequenceDiagramParticipant[] = [];
		const seen = new Set<string>();
		for (const item of rec.participants) {
			if (typeof item !== 'object' || item === null) return null;
			const p = item as Record<string, unknown>;
			const id = cleanStr(p.id, 40);
			const label = cleanStr(p.label, 80);
			if (!id || !label || seen.has(id)) return null;
			seen.add(id);
			const sub = cleanStr(p.sub, 80);
			participants.push(sub ? { id, label, sub } : { id, label });
		}
		const steps: SequenceDiagramStep[] = [];
		for (const item of rec.steps) {
			if (typeof item !== 'object' || item === null) return null;
			const s = item as Record<string, unknown>;
			const from = cleanStr(s.from, 40);
			const to = cleanStr(s.to, 40);
			const label = cleanStr(s.label, 120);
			if (!from || !to || !label || !seen.has(from) || !seen.has(to)) return null;
			const rawStyle = s.style;
			const style =
				typeof rawStyle === 'string' && VALID_SEQ_STYLES.has(rawStyle as SequenceStepStyle)
					? (rawStyle as SequenceStepStyle)
					: from === to
						? 'self'
						: 'call';
			steps.push({ from, to, label, style });
		}
		return { kind: 'sequence', ...(caption ? { caption } : {}), participants, steps };
	}

	if (rec.kind === 'flow') {
		if (!Array.isArray(rec.nodes) || rec.nodes.length < 2 || rec.nodes.length > 12) return null;
		if (!Array.isArray(rec.edges) || rec.edges.length < 1 || rec.edges.length > 20) return null;
		const nodes: FlowDiagramNode[] = [];
		const seen = new Set<string>();
		for (const item of rec.nodes) {
			if (typeof item !== 'object' || item === null) return null;
			const n = item as Record<string, unknown>;
			const id = cleanStr(n.id, 40);
			const label = cleanStr(n.label, 80);
			if (!id || !label || seen.has(id)) return null;
			seen.add(id);
			const sub = cleanStr(n.sub, 80);
			const accent = n.accent === true ? true : undefined;
			nodes.push({ id, label, ...(sub ? { sub } : {}), ...(accent ? { accent } : {}) });
		}
		const edges: FlowDiagramEdge[] = [];
		for (const item of rec.edges) {
			if (typeof item !== 'object' || item === null) return null;
			const e = item as Record<string, unknown>;
			const from = cleanStr(e.from, 40);
			const to = cleanStr(e.to, 40);
			if (!from || !to || !seen.has(from) || !seen.has(to)) return null;
			const label = cleanStr(e.label, 80);
			const dashed = e.dashed === true ? true : undefined;
			edges.push({ from, to, ...(label ? { label } : {}), ...(dashed ? { dashed } : {}) });
		}
		const direction = rec.direction === 'TB' ? 'TB' : 'LR';
		return { kind: 'flow', ...(caption ? { caption } : {}), direction, nodes, edges };
	}

	return null;
}

export function diagramPlainText(spec: DiagramSpec): string {
	const parts: string[] = [];
	if (spec.caption) parts.push(spec.caption);
	if (spec.kind === 'sequence') {
		for (const p of spec.participants) {
			parts.push(p.label);
			if (p.sub) parts.push(p.sub);
		}
		for (const s of spec.steps) parts.push(s.label);
	} else {
		for (const n of spec.nodes) {
			parts.push(n.label);
			if (n.sub) parts.push(n.sub);
		}
		for (const e of spec.edges) {
			if (e.label) parts.push(e.label);
		}
	}
	return parts.join(' ').trim();
}

function markerDefs(prefix: string): string {
	return `<defs><marker id="${prefix}-solid" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M 0 1 L 10 5 L 0 9 z" fill="var(--aka)"/></marker><marker id="${prefix}-muted" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M 0 1 L 10 5 L 0 9 z" fill="var(--w-faint)"/></marker></defs>`;
}

function renderSequenceSvg(spec: SequenceDiagramSpec, idPrefix: string): string {
	const count = spec.participants.length;
	const colGap = Math.max(170, Math.min(300, Math.floor(620 / count)));
	const padX = 95;
	const width = padX * 2 + (count - 1) * colGap;
	const topY = 20;
	const boxW = Math.min(168, colGap - 20);
	const boxH = 46;
	const startY = 102;
	const rowGap = 48;
	const endY = startY + spec.steps.length * rowGap + 14;
	const colX = spec.participants.map((_, idx) => padX + idx * colGap);
	const idxOf = new Map(spec.participants.map((p, idx) => [p.id, idx]));

	const parts: string[] = [
		`<svg viewBox="0 0 ${width} ${endY + 14}" role="img" aria-label="${escapeXml(spec.caption ?? 'Diagrama de secuencia')}">`,
		markerDefs(idPrefix),
	];

	spec.participants.forEach((p, idx) => {
		const cx = colX[idx];
		const labelY = p.sub ? topY + 20 : topY + 28;
		parts.push(
			`<line x1="${cx}" y1="${topY + boxH}" x2="${cx}" y2="${endY}" stroke="var(--w-border)" stroke-width="1.25" stroke-dasharray="4 4"/>`,
			`<rect x="${cx - boxW / 2}" y="${topY}" width="${boxW}" height="${boxH}" rx="8" fill="var(--w-code-bg)" stroke="var(--w-aka-border-soft)" stroke-width="1.2"/>`,
			`<text x="${cx}" y="${labelY}" text-anchor="middle" fill="var(--w-foreground)" font-family="var(--font-zen-stack)" font-size="13" font-weight="600">${escapeXml(p.label)}</text>`,
		);
		if (p.sub) {
			parts.push(
				`<text x="${cx}" y="${topY + 37}" text-anchor="middle" fill="var(--w-faint)" font-family="var(--font-mono)" font-size="10">${escapeXml(p.sub)}</text>`,
			);
		}
	});

	spec.steps.forEach((step, idx) => {
		const y = startY + idx * rowGap;
		const fromIdx = idxOf.get(step.from) ?? 0;
		const toIdx = idxOf.get(step.to) ?? 0;
		const fromX = colX[fromIdx];
		const toX = colX[toIdx];

		if (step.style === 'self' || fromIdx === toIdx) {
			const dir = fromIdx === 0 ? -1 : 1;
			const xOut = fromX + dir * 24;
			const pillW = Math.min(200, Math.max(96, step.label.length * 7 + 16));
			parts.push(
				`<path d="M ${fromX} ${y - 8} H ${xOut} V ${y + 10} H ${fromX}" fill="none" stroke="var(--w-faint)" stroke-width="1.2" marker-end="url(#${idPrefix}-muted)"/>`,
				`<rect x="${fromX - pillW / 2}" y="${y - 24}" width="${pillW}" height="19" rx="4" fill="var(--w-panel)"/>`,
				`<text x="${fromX}" y="${y - 10}" text-anchor="middle" fill="var(--w-faint)" font-family="var(--font-mono)" font-size="11">${escapeXml(step.label)}</text>`,
			);
			return;
		}

		const isReply = step.style === 'reply';
		const isDashed = step.style === 'dashed';
		const stroke = isDashed ? 'var(--w-faint)' : 'var(--aka)';
		const marker = isDashed ? `url(#${idPrefix}-muted)` : `url(#${idPrefix}-solid)`;
		const dash = isReply || isDashed ? ' stroke-dasharray="5 4"' : '';
		const midX = (fromX + toX) / 2;

		parts.push(
			`<line x1="${fromX}" y1="${y}" x2="${toX}" y2="${y}" stroke="${stroke}" stroke-width="1.4"${dash} marker-end="${marker}"/>`,
			`<text x="${midX}" y="${y - 8}" text-anchor="middle" fill="${isDashed ? 'var(--w-faint)' : 'var(--w-foreground)'}" font-family="var(--font-mono)" font-size="11.5">${escapeXml(step.label)}</text>`,
		);
	});

	parts.push('</svg>');
	return parts.join('');
}

function renderFlowSvg(spec: FlowDiagramSpec, idPrefix: string): string {
	const isVertical = spec.direction === 'TB';
	const boxW = isVertical ? 220 : 152;
	const boxH = 52;
	const gap = isVertical ? 46 : 56;
	const padX = 28;
	const padY = 24;

	const count = spec.nodes.length;
	const width = isVertical ? boxW + padX * 2 + 120 : padX * 2 + count * boxW + (count - 1) * gap;
	const height = isVertical ? padY * 2 + count * boxH + (count - 1) * gap : boxH + padY * 2 + 34;

	const positions = new Map<string, { x: number; y: number }>();
	spec.nodes.forEach((node, idx) => {
		const x = isVertical ? width / 2 - boxW / 2 : padX + idx * (boxW + gap);
		const y = isVertical ? padY + idx * (boxH + gap) : padY + 14;
		positions.set(node.id, { x, y });
	});

	const parts: string[] = [
		`<svg viewBox="0 0 ${width} ${height}" role="img" aria-label="${escapeXml(spec.caption ?? 'Diagrama de flujo')}">`,
		markerDefs(idPrefix),
	];

	for (const edge of spec.edges) {
		const a = positions.get(edge.from);
		const b = positions.get(edge.to);
		if (!a || !b) continue;

		const stroke = edge.dashed ? 'var(--w-faint)' : 'var(--aka)';
		const marker = edge.dashed ? `url(#${idPrefix}-muted)` : `url(#${idPrefix}-solid)`;
		const dash = edge.dashed ? ' stroke-dasharray="5 4"' : '';

		if (isVertical) {
			const x1 = a.x + boxW / 2;
			const y1 = a.y + boxH;
			const x2 = b.x + boxW / 2;
			const y2 = b.y;
			parts.push(
				`<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="${stroke}" stroke-width="1.4"${dash} marker-end="${marker}"/>`,
			);
			if (edge.label) {
				parts.push(
					`<text x="${x1 + 10}" y="${(y1 + y2) / 2 + 4}" fill="var(--w-faint)" font-family="var(--font-mono)" font-size="11">${escapeXml(edge.label)}</text>`,
				);
			}
		} else {
			const x1 = a.x + boxW;
			const y1 = a.y + boxH / 2;
			const x2 = b.x;
			const y2 = b.y + boxH / 2;
			parts.push(
				`<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="${stroke}" stroke-width="1.4"${dash} marker-end="${marker}"/>`,
			);
			if (edge.label) {
				parts.push(
					`<text x="${(x1 + x2) / 2}" y="${y1 - 8}" text-anchor="middle" fill="var(--w-faint)" font-family="var(--font-mono)" font-size="11">${escapeXml(edge.label)}</text>`,
				);
			}
		}
	}

	for (const node of spec.nodes) {
		const pos = positions.get(node.id)!;
		const cx = pos.x + boxW / 2;
		const fill = node.accent ? 'var(--w-aka-tint-2)' : 'var(--w-code-bg)';
		const stroke = node.accent ? 'var(--aka)' : 'var(--w-aka-border-soft)';
		const labelY = node.sub ? pos.y + 23 : pos.y + 31;
		parts.push(
			`<rect x="${pos.x}" y="${pos.y}" width="${boxW}" height="${boxH}" rx="8" fill="${fill}" stroke="${stroke}" stroke-width="1.25"/>`,
			`<text x="${cx}" y="${labelY}" text-anchor="middle" fill="var(--w-foreground)" font-family="var(--font-zen-stack)" font-size="13" font-weight="600">${escapeXml(node.label)}</text>`,
		);
		if (node.sub) {
			parts.push(
				`<text x="${cx}" y="${pos.y + 40}" text-anchor="middle" fill="var(--w-faint)" font-family="var(--font-mono)" font-size="10">${escapeXml(node.sub)}</text>`,
			);
		}
	}

	parts.push('</svg>');
	return parts.join('');
}

let diagramRenderSeq = 0;

/** Renders a validated `DiagramSpec` into a self-contained, theme-aware Vigilia SVG string. */
export function renderDiagramSvg(spec: DiagramSpec): string {
	diagramRenderSeq += 1;
	const prefix = `vdiag-${diagramRenderSeq}`;
	return spec.kind === 'sequence'
		? renderSequenceSvg(spec, prefix)
		: renderFlowSvg(spec, prefix);
}
