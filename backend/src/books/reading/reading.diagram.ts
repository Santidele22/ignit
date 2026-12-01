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

/**
 * Strictly validates an untrusted diagram spec (from admin/MCP patches)
 * ensuring bounded sizes and zero dangling participant/node references.
 */
export function validateDiagramSpec(raw: unknown): DiagramSpec | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const rec = raw as Record<string, unknown>;
  const caption = cleanStr(rec.caption, 240) ?? undefined;

  if (rec.kind === 'sequence') {
    if (!Array.isArray(rec.participants) || rec.participants.length < 2 || rec.participants.length > 6) {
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

    return {
      kind: 'sequence',
      ...(caption ? { caption } : {}),
      participants,
      steps,
    };
  }

  if (rec.kind === 'flow') {
    if (!Array.isArray(rec.nodes) || rec.nodes.length < 2 || rec.nodes.length > 12) {
      return null;
    }
    if (!Array.isArray(rec.edges) || rec.edges.length < 1 || rec.edges.length > 20) {
      return null;
    }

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
      nodes.push({
        id,
        label,
        ...(sub ? { sub } : {}),
        ...(accent ? { accent } : {}),
      });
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
      edges.push({
        from,
        to,
        ...(label ? { label } : {}),
        ...(dashed ? { dashed } : {}),
      });
    }

    const direction = rec.direction === 'TB' ? 'TB' : 'LR';
    return {
      kind: 'flow',
      ...(caption ? { caption } : {}),
      direction,
      nodes,
      edges,
    };
  }

  return null;
}
